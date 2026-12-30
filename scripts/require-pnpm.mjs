// Stops npm from making the package. It ignores the exports and bin in publishConfig, so nothing could be imported.
if (!process.env.npm_config_user_agent?.startsWith("pnpm/")) {
  console.error("Use pnpm to pack or publish Telma. A package made by other tools doesn't work.");
  process.exit(1);
}
