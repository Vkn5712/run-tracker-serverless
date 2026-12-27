#!/usr/bin/env bash
# One-time setup of an AWS account. Afterwards every push to main deploys from GitHub Actions.
#   aws login
#   scripts/aws-setup.sh <12-digit account id> <email for cost alerts>
# The account id has to be typed so that this cannot run in whichever account is signed in.
set -euo pipefail

want=${1:?usage: aws-setup.sh <account id> <alert email>}
email=${2:?usage: aws-setup.sh <account id> <alert email>}
repo=Vkn5712/run-tracker-serverless
region=${AWS_REGION:-ap-south-1}
export AWS_REGION=$region

have=$(aws sts get-caller-identity --query Account --output text)
if [[ $have != "$want" ]]; then
  echo "Signed in to account $have, not $want. Nothing was changed." >&2
  exit 1
fi
if [[ $(gh api user --jq .login) != "${repo%%/*}" ]]; then
  echo "The GitHub CLI is not signed in as ${repo%%/*}. Nothing was changed." >&2
  exit 1
fi

cd "$(dirname "$0")/../infra"
npx cdk bootstrap "aws://$want/$region"
npx cdk deploy RunTrackerGitHub --exclusively --require-approval never --parameters "AlertEmail=$email"
role=$(aws cloudformation describe-stacks --stack-name RunTrackerGitHub --region "$region" \
  --query "Stacks[0].Outputs[?OutputKey=='DeployRoleArn'].OutputValue" --output text)

# The production environment, and with it the role, is only for the main branch.
gh api -X PUT "repos/$repo/environments/production" --silent --input - <<'JSON'
{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
JSON
gh api "repos/$repo/environments/production/deployment-branch-policies" --jq '.branch_policies[].name' | grep -qx main ||
  gh api -X POST "repos/$repo/environments/production/deployment-branch-policies" -f name=main --silent

gh variable set AWS_REGION --repo "$repo" --body "$region"
gh variable set AWS_DEPLOY_ROLE_ARN --repo "$repo" --body "$role"
gh workflow run ci.yml --repo "$repo" --ref main
echo "Set up. The first deployment is running: https://github.com/$repo/actions"
