import { CfnOutput, CfnParameter, Duration, Stack, type StackProps } from "aws-cdk-lib";
import { CfnBudget } from "aws-cdk-lib/aws-budgets";
import * as iam from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";

/**
 * GitHub's immutable subject for this repository's "production" environment. Repositories created
 * after 15 July 2026 put the owner and repository ids in the token, so a trust policy written the
 * older way ("repo:owner/name:...") never matches. The ids also mean that somebody who later
 * registers a deleted account or repository name cannot use this role.
 *   gh api repos/Vkn5712/run-tracker-serverless/actions/oidc/customization/sub
 */
export const GITHUB_SUBJECT = "repo:Vkn5712@117984079/run-tracker-serverless@1494737601:environment:production";

/** What GitHub Actions needs to deploy, and an email if the account is ever going to be charged. */
export class GitHubDeployStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps = {}) {
    super(scope, id, props);

    const github = new iam.CfnOIDCProvider(this, "GitHub", {
      url: "https://token.actions.githubusercontent.com",
      clientIdList: ["sts.amazonaws.com"],
    });
    const role = new iam.Role(this, "DeployRole", {
      description: "Assumed by GitHub Actions to run cdk deploy",
      maxSessionDuration: Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(github.attrArn, {
        StringEquals: {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": GITHUB_SUBJECT,
        },
      }),
    });
    // No rights of its own: it can only step into the roles that "cdk bootstrap" made.
    role.addToPolicy(new iam.PolicyStatement({
      actions: ["sts:AssumeRole"],
      resources: [`arn:${this.partition}:iam::${this.account}:role/cdk-hnb659fds-*-${this.account}-${this.region}`],
    }));

    // A parameter, so the address stays out of the repository.
    const email = new CfnParameter(this, "AlertEmail", { description: "Where to send cost alerts", noEcho: true });
    new CfnBudget(this, "CostAlert", {
      budget: {
        budgetType: "COST", timeUnit: "MONTHLY", budgetLimit: { amount: 1, unit: "USD" },
        // Count usage before credits, or free-plan credits would hide the spending until they ran out.
        costTypes: { includeCredit: false, includeRefund: false },
      },
      notificationsWithSubscribers: (["ACTUAL", "FORECASTED"] as const).map((notificationType) => ({
        notification: { notificationType, comparisonOperator: "GREATER_THAN", threshold: 100, thresholdType: "PERCENTAGE" },
        subscribers: [{ subscriptionType: "EMAIL", address: email.valueAsString }],
      })),
    });

    new CfnOutput(this, "DeployRoleArn", { value: role.roleArn });
  }
}
