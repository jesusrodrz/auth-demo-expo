const fs = require("node:fs");
const path = require("node:path");

const packageRoot = path.join(
  __dirname,
  "..",
  "node_modules",
  "expo-modules-jsi",
);
const sourceRoot = path.join(packageRoot, "apple", "Sources", "ExpoModulesJSI");

if (!fs.existsSync(sourceRoot)) {
  process.exit(0);
}

const swiftFiles = [];

function collectSwiftFiles(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      collectSwiftFiles(entryPath);
      continue;
    }

    if (entry.isFile() && entry.name.endsWith(".swift")) {
      swiftFiles.push(entryPath);
    }
  }
}

collectSwiftFiles(sourceRoot);

let changedFiles = 0;

for (const filePath of swiftFiles) {
  const source = fs.readFileSync(filePath, "utf8");
  let patched = source.replace(/\bweak let runtime:/g, "weak var runtime:");

  patched = patched
    .replace(
      "internal final class HostFunctionContext: Sendable",
      "internal final class HostFunctionContext: @unchecked Sendable",
    )
    .replace(
      "internal final class UnownedThisHostFunctionContext: Sendable",
      "internal final class UnownedThisHostFunctionContext: @unchecked Sendable",
    )
    .replace(
      "internal final class HostObjectContext: Sendable",
      "internal final class HostObjectContext: @unchecked Sendable",
    )
    .replace(
      "public final class JavaScriptPropNameID: JavaScriptType",
      "public final class JavaScriptPropNameID: JavaScriptType, @unchecked Sendable",
    )
    .replace(
      "public final class JavaScriptError: Error, Sendable",
      "public final class JavaScriptError: Error, @unchecked Sendable",
    )
    .replace(
      "public final class JavaScriptValue: JavaScriptType, Equatable, Escapable",
      "public final class JavaScriptValue: JavaScriptType, Equatable, Escapable, @unchecked Sendable",
    )
    .replace(
      /public final class JavaScriptValue: JavaScriptType, Equatable, Escapable(?!, @unchecked Sendable)/g,
      "public final class JavaScriptValue: JavaScriptType, Equatable, Escapable, @unchecked Sendable",
    )
    .replace(/(, @unchecked Sendable)+/g, ", @unchecked Sendable");

  if (patched !== source) {
    fs.writeFileSync(filePath, patched);
    changedFiles += 1;
  }
}

if (changedFiles > 0) {
  console.log(
    `Patched expo-modules-jsi for Xcode 26 Swift weak var compatibility (${changedFiles} files).`,
  );
}
