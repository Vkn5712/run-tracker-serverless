import { App } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";

import { GitHubDeployStack } from "../lib/github-deploy-stack";

const stack = new GitHubDeployStack(new App(), "Test", { env: { account: "123456789012", region: "ap-south-1" } });
const template = Template.fromStack(stack);
const only = (type: string) => {
  const found = Object.values(template.findResources(type));
  expect(found).toHaveLength(1);
  return found[0]!.Properties;
};

test("only this repository's production environment can assume the deploy role", () => {
  const statements = only("AWS::IAM::Role").AssumeRolePolicyDocument.Statement;
  expect(statements).toHaveLength(1);
  expect(statements[0].Action).toBe("sts:AssumeRoleWithWebIdentity");
  // StringEquals with no wildcard, and the immutable form with the owner and repository ids.
  expect(statements[0].Condition).toEqual({
    StringEquals: {
      "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
      "token.actions.githubusercontent.com:sub":
        "repo:Vkn5712@117984079/run-tracker-serverless@1494737601:environment:production",
    },
  });
});

test("the deploy role can do nothing except assume the CDK bootstrap roles in its own account and region", () => {
  const statements = only("AWS::IAM::Policy").PolicyDocument.Statement;
  expect(statements).toHaveLength(1);
  expect(statements[0].Action).toBe("sts:AssumeRole");
  expect(JSON.stringify(statements[0].Resource)).toContain(":iam::123456789012:role/cdk-hnb659fds-*-123456789012-ap-south-1");
});

test("a one-dollar budget emails before and after the limit is passed, and does not net off credits", () => {
  const p = only("AWS::Budgets::Budget");
  expect(p.Budget.BudgetLimit).toEqual({ Amount: 1, Unit: "USD" });
  expect(p.Budget.CostTypes.IncludeCredit).toBe(false);
  expect(p.NotificationsWithSubscribers.map((n: any) => n.Notification.NotificationType)).toEqual(["ACTUAL", "FORECASTED"]);
});
