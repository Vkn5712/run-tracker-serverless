/** Unit tests run anywhere; integration tests need DynamoDB Local (see README). */
const common = { preset: "ts-jest", testEnvironment: "node" };
module.exports = {
  projects: [
    { ...common, displayName: "unit", testMatch: ["<rootDir>/test/**/*.test.ts"], testPathIgnorePatterns: ["/integration/"] },
    { ...common, displayName: "integration", testMatch: ["<rootDir>/test/integration/**/*.test.ts"] },
  ],
  collectCoverageFrom: ["src/domain/**/*.ts", "src/handlers.ts", "src/store.ts"],
  // Set just under what the unit tests reach today, so coverage can only go up.
  coverageThreshold: {
    global: { lines: 90, statements: 87, branches: 70 },      // handlers and store (the domain has its own line)
    "./src/domain/": { lines: 98, statements: 98, branches: 90 },
  },
};
