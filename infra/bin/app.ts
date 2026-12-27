import { App } from "aws-cdk-lib";

import { GitHubDeployStack } from "../lib/github-deploy-stack";
import { RunTrackerStack } from "../lib/run-tracker-stack";

const app = new App();
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION ?? "ap-south-1" };

// Deployed once, by hand (scripts/aws-setup.sh): the role GitHub Actions uses, and a cost alert.
new GitHubDeployStack(app, "RunTrackerGitHub", { env });

new RunTrackerStack(app, "RunTracker", {
  env,
  // Comma-separated origins allowed to call the API from a browser, besides the CloudFront site.
  extraCorsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:5173").split(","),
});
