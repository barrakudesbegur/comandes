import { copyFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { IOSConfig, withXcodeProject, type ConfigPlugin } from 'expo/config-plugins';

/**
 * Apple's Tap to Pay on iPhone Marketing Toolkit images (the «Hero» in-app tile, in Catalan) into the iPhone app,
 * as bundle resources: copied from `assets/apple-tap-to-pay/*.jpg` into the generated Xcode project and added to its
 * resources build phase. The app loads them by file name (TapToPayIntro.tsx › HeroImage).
 *
 * The toolkit is gated by Apple and this repo is public, so the images are gitignored (apps/member/.gitignore) and
 * never imported from JavaScript: Metro and CI would fail without them. Where they're missing (a fresh clone, CI, an
 * EAS upload that left them out), this copies nothing and the announcement falls back to Apple's copy as text.
 * app.config.ts applies it only to builds with Tap to Pay on iPhone (`TAP_TO_PAY_IOS`).
 */
const SOURCE = join('assets', 'apple-tap-to-pay');

export const withAppleTapToPayAssets: ConfigPlugin = (config) =>
  withXcodeProject(config, (mod) => {
    const { projectRoot, platformProjectRoot, projectName } = mod.modRequest;
    const source = join(projectRoot, SOURCE);
    if (projectName === undefined || !existsSync(source)) return mod;
    const images = readdirSync(source).filter((file) => file.endsWith('.jpg'));
    for (const image of images) {
      copyFileSync(join(source, image), join(platformProjectRoot, projectName, image));
      // Skipped when it's there already (a second prebuild).
      IOSConfig.XcodeUtils.addResourceFileToGroup({
        filepath: join(projectName, image),
        groupName: projectName,
        isBuildFile: true,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- `xcode` has no types of its own; Expo's ambient declarations for it aren't in this project, so its XcodeProject reads as an error type here.
        project: mod.modResults,
      });
    }
    return mod;
  });
