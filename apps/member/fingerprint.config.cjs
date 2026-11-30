// @ts-check
// What the `fingerprint` runtime version hashes (docs/ops/mobile.md › Updates). An update reaches a build only when
// both fingerprints match, so this must skip exactly what differs between a build and `eas update` without touching
// the native runtime. It's `.cjs` because @expo/fingerprint loads it with `require` and this package is ESM.

/** @type {import('@expo/fingerprint').Config} */
module.exports = {
  sourceSkips: [
    // The balanced preset (the default).
    'PackageJsonAndroidAndIosScriptsIfNotContainRun',
    'ExpoConfigVersions',
    'ExpoConfigRuntimeVersionIfString',
    'EasJson',
    'Easignore',
    'AutolinkingConfigPaths',
    // The variant's names, ids and icons (app.config.ts › APP_VARIANT, APPLE_ACCOUNT). eas.json sets them for builds,
    // and `eas update` never sees eas.json, so they must not count. `production-personal` builds then share
    // production's fingerprint. An icon can't change without a new build anyway.
    'ExpoConfigNames',
    'ExpoConfigAndroidPackage',
    'ExpoConfigIosBundleIdentifier',
    'ExpoConfigAssets',
  ],
  ignorePaths: [
    // The workspace packages app.config.ts imports (@comandes/theme, for the splash colours) are plain TypeScript.
    // The colours it takes are hashed as part of the config itself; without this, every JavaScript-only change to the
    // theme would change the fingerprint and stop updates until new builds.
    '../../packages/**/*',
  ],
};
