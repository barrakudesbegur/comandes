// @ts-check
// What the `fingerprint` runtime version hashes (docs/ops/mobile.md › Updates). An update reaches a build only when
// both fingerprints match, so this must skip exactly what differs between a build and its updates without touching
// the native runtime. It's `.cjs` because @expo/fingerprint loads it with `require` and this package is ESM.

// The file Android push reads, when this build has it (app.config.ts › GOOGLE_SERVICES_JSON).
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;

// `LEGACY_EAS=1` (app.config.ts): `eas update` for the builds members installed before the switch, until the cut on
// 28 Dec. Their fingerprint hashed this folder's .gitignore as it was then (commit f2a5aa7); two lines added since
// (eas credentials' files, the update certificates) would split it from theirs, so it's hashed as it was. Delete this
// with the legacy branch.
const legacyEas = process.env.LEGACY_EAS === '1';
const LEGACY_GITIGNORE = `# Learn more https://docs.github.com/en/get-started/getting-started-with-git/ignoring-files

# dependencies
node_modules/

# Expo
.expo/
dist/
web-build/
expo-env.d.ts

# Native
.kotlin/
*.orig.*
*.jks
*.p8
*.p12
*.key
*.mobileprovision

# Metro
.metro-health-check*

# debug
npm-debug.*
yarn-debug.*
yarn-error.*

# macOS
.DS_Store
*.pem

# local env files
.env*.local

# typescript
*.tsbuildinfo


# generated native folders
/ios
/android

# Apple's Tap to Pay on iPhone Marketing Toolkit assets: gated by Apple, kept out of the public repo (docs/ops/mobile.md › 5d)
/assets/apple-tap-to-pay/*.jpg
`;

/** @type {import('@expo/fingerprint').FileHookTransformFunction} */
function legacyGitignore(source, chunk, isEndOfFile) {
  if (source.type !== 'file' || source.filePath !== '.gitignore') return chunk;
  // The file streams in chunks: drop them, and hash the old text once, at its end.
  return isEndOfFile ? LEGACY_GITIGNORE : null;
}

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
    // The Expo project id, which app.config.ts imports for `LEGACY_EAS`: it's hashed as part of that config, where it
    // counts, and today's builds were made without the file.
    'src/platform/expo-project.ts',
    // Firebase's google-services.json (Android push, app.config.ts › GOOGLE_SERVICES_JSON) is a secret file the build
    // gets from .secrets/ or the GitHub environment (EAS put it at `../eas-environment-secrets/<hash>`); the update
    // script never sees it, so hashing it would split their fingerprints. Any name it might have, and its own name
    // when it's set (a `**/` pattern matches outside the project too). A change to it needs a build anyway.
    '**/eas-environment-secrets/**',
    '**/google-services*.json',
    ...(googleServicesFile === undefined ? [] : [`**/${googleServicesFile.split('/').at(-1) ?? ''}`]),
  ],
  ...(legacyEas ? { fileHookTransform: legacyGitignore } : {}),
};
