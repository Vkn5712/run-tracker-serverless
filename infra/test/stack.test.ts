/**
 * The infrastructure, tested like code: synthesise the CloudFormation template (no AWS account
 * needed) and assert the properties that matter for safety, cost and correctness.
 */
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";

import { createTableInput } from "../../api/src/table";
import { RunTrackerStack } from "../lib/run-tracker-stack";

// Skip esbuild bundling: these tests look at the template, not the code inside the zip.
const app = new App({ context: { "aws:cdk:bundling-stacks": [] } });
const stack = new RunTrackerStack(app, "Test", { env: { account: "123456789012", region: "ap-south-1" } });
const template = Template.fromStack(stack);
const resources = (type: string) => Object.entries(template.findResources(type));

test("the table matches the definition the API and integration tests use", () => {
  const expected = createTableInput("x");
  template.hasResourceProperties("AWS::DynamoDB::Table", {
    KeySchema: expected.KeySchema,
    AttributeDefinitions: Match.arrayWith(expected.AttributeDefinitions!.map((a) => Match.objectLike(a))),
    LocalSecondaryIndexes: [Match.objectLike({ IndexName: "byDate", KeySchema: expected.LocalSecondaryIndexes![0]!.KeySchema })],
    ProvisionedThroughput: expected.ProvisionedThroughput,
  });
});

test("the table stays inside the always-free allowance of 25 read and 25 write units", () => {
  const { ProvisionedThroughput: t, BillingMode } = resources("AWS::DynamoDB::Table")[0]![1].Properties;
  expect(BillingMode).not.toBe("PAY_PER_REQUEST");
  expect(t.ReadCapacityUnits).toBeLessThanOrEqual(25);
  expect(t.WriteCapacityUnits).toBeLessThanOrEqual(25);
});

test("CloudFront is created before the protected table, so a refused distribution strands nothing", () => {
  const [cdnId] = resources("AWS::CloudFront::Distribution")[0]!;
  expect(resources("AWS::DynamoDB::Table")[0]![1].DependsOn).toContain(cdnId);
});

test("the table is protected: point-in-time recovery, deletion protection, retained on stack delete", () => {
  template.hasResourceProperties("AWS::DynamoDB::Table", {
    PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
    DeletionProtectionEnabled: true,
  });
  template.hasResource("AWS::DynamoDB::Table", { DeletionPolicy: "Retain", UpdateReplacePolicy: "Retain" });
});

test("both functions run Node.js 24 on ARM with a short timeout", () => {
  const fns = resources("AWS::Lambda::Function").filter(([id]) => /ReadFunction|WriteFunction/.test(id));
  expect(fns).toHaveLength(2);
  for (const [, f] of fns) {
    expect(f.Properties.Runtime).toBe("nodejs24.x");
    expect(f.Properties.Architectures).toEqual(["arm64"]);
    expect(f.Properties.Timeout).toBeLessThanOrEqual(10);
  }
});

function dynamoActions(functionId: string): string[] {
  const policies = resources("AWS::IAM::Policy").filter(([id]) => id.startsWith(functionId));
  return policies.flatMap(([, p]) => p.Properties.PolicyDocument.Statement)
    .flatMap((s: { Action: string | string[] }) => ([] as string[]).concat(s.Action))
    .filter((a: string) => a.startsWith("dynamodb:"));
}

test("least privilege: the read function cannot write, the write function can", () => {
  const read = dynamoActions("ReadFunction");
  const write = dynamoActions("WriteFunction");
  expect(read).toContain("dynamodb:Query");
  for (const action of ["dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:BatchWriteItem"]) {
    expect(read).not.toContain(action);
    expect(write).toContain(action);
  }
});

test("every route needs a Cognito token, and there are exactly the seven routes the API serves", () => {
  const routes = resources("AWS::ApiGatewayV2::Route").map(([, r]) => r.Properties);
  expect(routes.map((r) => r.RouteKey).sort()).toEqual(
    ["DELETE /runs/{id}", "GET /runs", "GET /runs/{id}", "GET /stats", "POST /runs", "PUT /goal", "PUT /runs/{id}"]);
  for (const r of routes) expect(r.AuthorizationType).toBe("JWT");
});

test("the API is throttled and only allows the site's origin", () => {
  template.hasResourceProperties("AWS::ApiGatewayV2::Stage", {
    StageName: "$default",
    DefaultRouteSettings: { ThrottlingRateLimit: 20, ThrottlingBurstLimit: 40 },
  });
  const api = resources("AWS::ApiGatewayV2::Api")[0]![1].Properties;
  expect(api.CorsConfiguration.AllowOrigins).not.toContain("*");
});

test("the site bucket is private and served only through CloudFront over HTTPS", () => {
  template.hasResourceProperties("AWS::S3::Bucket", {
    PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
  });
  template.resourceCountIs("AWS::CloudFront::OriginAccessControl", 1);
  template.hasResourceProperties("AWS::CloudFront::Distribution", {
    DistributionConfig: Match.objectLike({ DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: "redirect-to-https" }) }),
  });
});

test("server errors raise alarms", () => {
  template.resourceCountIs("AWS::CloudWatch::Alarm", 3);
  template.hasResourceProperties("AWS::CloudWatch::Alarm", { MetricName: "5xx", Namespace: "AWS/ApiGateway" });
});

test("the browser client has no secret and the password policy is not trivial", () => {
  template.hasResourceProperties("AWS::Cognito::UserPoolClient", { GenerateSecret: false });
  template.hasResourceProperties("AWS::Cognito::UserPool", {
    Policies: { PasswordPolicy: Match.objectLike({ MinimumLength: 10 }) },
  });
});
