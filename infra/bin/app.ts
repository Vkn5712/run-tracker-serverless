import { App } from "aws-cdk-lib";

import { RunTrackerStack } from "../lib/run-tracker-stack";

const app = new App();
new RunTrackerStack(app, "RunTracker", {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION ?? "ap-south-1" },
  // Comma-separated origins allowed to call the API from a browser, besides the CloudFront site.
  extraCorsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:5173").split(","),
});
