module.exports = {
  testEnvironment: "jsdom",
  testMatch: ["<rootDir>/test/**/*.test.ts?(x)"],
  transform: {
    "^.+\\.tsx?$": ["ts-jest", { tsconfig: { jsx: "react-jsx", module: "commonjs", esModuleInterop: true, types: ["jest", "@testing-library/jest-dom"] } }],
  },
  moduleNameMapper: { "\\.css$": "<rootDir>/test/style-stub.js" },
  setupFilesAfterEnv: ["<rootDir>/test/setup.ts"],
};
