-- Expo Push is gone (ADR 0016, docs/plan-expo-cloud.md › The cut): the API pushes only to each phone's own APNs or
-- FCM token (`device_push_tokens`, 0010), and nothing reads or writes the Expo tokens any more. A device that never
-- sent its own token gets no push until the app sends one.
DROP TABLE expo_push_tokens;
