import { describe, expect, it } from 'vitest';

import { isLegacyBuild, newBuildLink, PLAY_URL, TESTFLIGHT_URL, type NewBuildState } from '@/platform/new-build';

const EAS_URL = 'https://u.expo.dev/617d4c56-3e84-4d89-80dc-2a596791282c';
const OUR_URL = 'https://comandes-updates.barrakudesbegur.org/manifest';

const oldIphone: NewBuildState = {
  platform: 'ios',
  applicationId: 'org.barrakudesbegur.comandes.personal',
  updateUrl: EAS_URL,
  newBuildAvailable: '1',
};

describe('isLegacyBuild', () => {
  it('is a build that asks Expo for its updates', () => {
    expect(isLegacyBuild(EAS_URL)).toBe(true);
    expect(isLegacyBuild('https://u.expo.dev')).toBe(true);
  });

  it('isn’t one of ours, a development build, or a look-alike host', () => {
    expect(isLegacyBuild(OUR_URL)).toBe(false);
    expect(isLegacyBuild('https://comandes-updates-staging.barrakudesbegur.org/manifest')).toBe(false);
    expect(isLegacyBuild(undefined)).toBe(false);
    expect(isLegacyBuild('https://u.expo.dev.example.org/x')).toBe(false);
    expect(isLegacyBuild('http://u.expo.dev/x')).toBe(false);
  });
});

describe('newBuildLink', () => {
  it('sends production iPhones on an old build to TestFlight', () => {
    expect(newBuildLink(oldIphone)).toEqual({ store: 'testflight', url: TESTFLIGHT_URL });
    expect(newBuildLink({ ...oldIphone, applicationId: 'org.barrakudesbegur.comandes' })).toEqual({
      store: 'testflight',
      url: TESTFLIGHT_URL,
    });
    expect(TESTFLIGHT_URL).toBe('https://testflight.apple.com/join/3SDTK6Nu');
  });

  it('sends production Android phones on an old build to Play', () => {
    expect(newBuildLink({ ...oldIphone, platform: 'android', applicationId: 'org.barrakudesbegur.comandes' })).toEqual({
      store: 'play',
      url: PLAY_URL,
    });
    expect(PLAY_URL).toBe('https://play.google.com/store/apps/details?id=org.barrakudesbegur.comandes');
  });

  it('says nothing until the new build is out', () => {
    expect(newBuildLink({ ...oldIphone, newBuildAvailable: undefined })).toBeUndefined();
    expect(newBuildLink({ ...oldIphone, newBuildAvailable: '0' })).toBeUndefined();
  });

  it('says nothing on a new build', () => {
    expect(newBuildLink({ ...oldIphone, updateUrl: OUR_URL })).toBeUndefined();
    expect(newBuildLink({ ...oldIphone, updateUrl: undefined })).toBeUndefined();
  });

  it('says nothing to prova, development builds, or an app with no id', () => {
    for (const platform of ['ios', 'android']) {
      for (const applicationId of ['org.barrakudesbegur.comandes.preview', 'org.barrakudesbegur.comandes.dev', null]) {
        expect(newBuildLink({ ...oldIphone, platform, applicationId })).toBeUndefined();
      }
    }
    expect(
      newBuildLink({ ...oldIphone, platform: 'android', applicationId: 'org.barrakudesbegur.comandes.personal' }),
    ).toBeUndefined();
  });

  it('says nothing on the web', () => {
    expect(newBuildLink({ ...oldIphone, platform: 'web' })).toBeUndefined();
  });
});
