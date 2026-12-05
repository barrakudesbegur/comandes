// @ts-check
// What the `fingerprint` runtime version hashes (docs/ops/mobile.md › Updates). An update reaches a build only when
// both fingerprints match, so this must skip exactly what differs between a build and its updates without touching
// the native runtime. It's `.cjs` because @expo/fingerprint loads it with `require` and this package is ESM.

// The file Android push reads, when this build has it (app.config.ts › GOOGLE_SERVICES_JSON).
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;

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
    // The variant's names, ids and icons (app.config.ts › APP_VARIANT, APPLE_ACCOUNT). An update is made once for
    // every build of its environment, so they must not count: `production-personal` builds then share production's
    // fingerprint. An icon can't change without a new build anyway.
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
    // Firebase's google-services.json (Android push, app.config.ts › GOOGLE_SERVICES_JSON) is a secret file the build
    // gets from .secrets/ or the GitHub environment; the update script may not have it, so hashing it would split their
    // fingerprints. Any name it might have, and its own name when it's set (a `**/` pattern matches outside the project
    // too). A change to it needs a build anyway.
    '**/google-services*.json',
    ...(googleServicesFile === undefined ? [] : [`**/${googleServicesFile.split('/').at(-1) ?? ''}`]),
  ],
};
