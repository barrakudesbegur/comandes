import { Stack } from 'expo-router';
import type { ReactNode } from 'react';

/** Admin spans events (GLOSSARY › Admin), so it lives outside `[eventId]`. W9 adds its screens to this stack. */
export default function AdminLayout(): ReactNode {
  return <Stack screenOptions={{ headerShown: false }} />;
}
