// A provider CLI stand-in for the installation tests: it answers the version probe the
// provider's `installation.inspect` runs and exits without starting a session.
if (process.argv.includes("--version")) {
  process.stdout.write(`${process.env.PASEO_FIXTURE_VERSION ?? "1.0.0"}\n`);
}
process.exit(0);
