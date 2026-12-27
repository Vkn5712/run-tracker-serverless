import * as fs from "node:fs";
import * as path from "node:path";

import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import { CorsHttpMethod, HttpApi, HttpMethod, HttpStage } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpUserPoolAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import { S3BucketOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import type { Construct } from "constructs";

import { CAPACITY, TABLE } from "../../api/src/table";

export interface RunTrackerStackProps extends StackProps {
  extraCorsOrigins?: string[];
}

const API_ENTRY = path.join(__dirname, "../../api/src/handlers.ts");
const WEB_DIST = path.join(__dirname, "../../web/dist");

export class RunTrackerStack extends Stack {
  constructor(scope: Construct, id: string, props: RunTrackerStackProps = {}) {
    super(scope, id, props);

    // ---- Data: one table, keys from the same definition the API and tests use ----
    const table = new dynamodb.Table(this, "Runs", {
      partitionKey: { name: TABLE.partitionKey, type: dynamodb.AttributeType.STRING },
      sortKey: { name: TABLE.sortKey, type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PROVISIONED,   // the always-free allowance; see table.ts
      readCapacity: CAPACITY.read,
      writeCapacity: CAPACITY.write,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,           // runners' data outlives a stack delete
    });
    table.addLocalSecondaryIndex({
      indexName: TABLE.dateIndex,
      sortKey: { name: TABLE.dateKey, type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // ---- Sign-in ----
    const users = new cognito.UserPool(this, "Users", {
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      passwordPolicy: { minLength: 10, requireDigits: true, requireLowercase: true, requireUppercase: false, requireSymbols: false },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const webClient = users.addClient("WebClient", {
      authFlows: { userPassword: true, userSrp: true },
      generateSecret: false,                          // a browser cannot keep a secret
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      preventUserExistenceErrors: true,
    });

    // ---- Functions: read-only and read-write, so a bug in a GET cannot change data ----
    const fn = (name: string, handler: "read" | "write") => {
      const logGroup = new logs.LogGroup(this, `${name}Logs`, {
        retention: logs.RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY,
      });
      return new NodejsFunction(this, name, {
        entry: API_ENTRY,
        handler,
        runtime: lambda.Runtime.NODEJS_24_X,
        architecture: lambda.Architecture.ARM_64,     // Graviton: cheaper per GB-second
        memorySize: 256,
        timeout: Duration.seconds(10),
        environment: { TABLE_NAME: table.tableName, NODE_OPTIONS: "--enable-source-maps" },
        bundling: { minify: true, sourceMap: true, target: "node24" },
        logGroup,
      });
    };
    const readFn = fn("ReadFunction", "read");
    const writeFn = fn("WriteFunction", "write");
    table.grantReadData(readFn);
    table.grantReadWriteData(writeFn);

    // ---- Web hosting: private bucket, served only through CloudFront ----
    const site = new s3.Bucket(this, "Site", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    const cdn = new cloudfront.Distribution(this, "Cdn", {
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(site),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
      },
      defaultRootObject: "index.html",
      // Client-side routes: unknown paths get the app, which routes them.
      errorResponses: [403, 404].map((httpStatus) => ({ httpStatus, responseHttpStatus: 200, responsePagePath: "/index.html" })),
    });

    // AWS can refuse CloudFront to a brand-new account until it is verified. Create the
    // distribution first, so that failure does not strand a table the rollback may not delete.
    table.node.addDependency(cdn);

    // ---- API ----
    const api = new HttpApi(this, "Api", {
      createDefaultStage: false,
      corsPreflight: {
        allowOrigins: [`https://${cdn.distributionDomainName}`, ...(props.extraCorsOrigins ?? [])],
        allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST, CorsHttpMethod.PUT, CorsHttpMethod.DELETE],
        allowHeaders: ["authorization", "content-type"],
        maxAge: Duration.hours(1),
      },
      defaultAuthorizer: new HttpUserPoolAuthorizer("Cognito", users, { userPoolClients: [webClient] }),
    });
    new HttpStage(this, "DefaultStage", {
      httpApi: api,
      stageName: "$default",
      autoDeploy: true,
      throttle: { rateLimit: 20, burstLimit: 40 },   // per account and route; protects the table and the bill
    });
    const readIntegration = new HttpLambdaIntegration("ReadIntegration", readFn);
    const writeIntegration = new HttpLambdaIntegration("WriteIntegration", writeFn);
    const routes: Array<[string, HttpMethod, HttpLambdaIntegration]> = [
      ["/runs", HttpMethod.GET, readIntegration],
      ["/runs/{id}", HttpMethod.GET, readIntegration],
      ["/stats", HttpMethod.GET, readIntegration],
      ["/runs", HttpMethod.POST, writeIntegration],
      ["/runs/{id}", HttpMethod.PUT, writeIntegration],
      ["/runs/{id}", HttpMethod.DELETE, writeIntegration],
      ["/goal", HttpMethod.PUT, writeIntegration],
    ];
    for (const [routePath, method, integration] of routes) {
      api.addRoutes({ path: routePath, methods: [method], integration });
    }

    // ---- The web app, with the deploy-time settings it needs ----
    if (fs.existsSync(WEB_DIST)) {
      new s3deploy.BucketDeployment(this, "DeploySite", {
        destinationBucket: site,
        distribution: cdn,
        sources: [
          s3deploy.Source.asset(WEB_DIST),
          s3deploy.Source.jsonData("config.json", {
            apiUrl: api.apiEndpoint,
            region: this.region,
            userPoolClientId: webClient.userPoolClientId,
          }),
        ],
      });
    }

    // ---- Alarms ----
    new cloudwatch.Alarm(this, "Api5xx", {
      metric: new cloudwatch.Metric({
        namespace: "AWS/ApiGateway", metricName: "5xx", dimensionsMap: { ApiId: api.apiId }, statistic: "Sum",
        period: Duration.minutes(5),
      }),
      threshold: 5, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: "More than 5 server errors in 5 minutes",
    });
    for (const [name, f] of [["ReadErrors", readFn], ["WriteErrors", writeFn]] as const) {
      new cloudwatch.Alarm(this, name, {
        metric: f.metricErrors({ period: Duration.minutes(5) }),
        threshold: 1, evaluationPeriods: 1, treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        alarmDescription: `${f.node.id} threw an unhandled error`,
      });
    }

    new CfnOutput(this, "ApiUrl", { value: api.apiEndpoint });
    new CfnOutput(this, "WebUrl", { value: `https://${cdn.distributionDomainName}` });
    new CfnOutput(this, "UserPoolClientId", { value: webClient.userPoolClientId });
    new CfnOutput(this, "TableName", { value: table.tableName });
  }
}
