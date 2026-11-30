import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { boxShadow } from '@comandes/theme';

import { fontFamily, makeStyles } from '@/theme';

// Placeholder from the scaffold: a themed screen, until the member app shell workstream builds the real one.
export default function Home(): ReactNode {
  const styles = useStyles();
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.card}>
        <Text accessibilityRole="header" style={styles.title}>
          comandes
        </Text>
        <Text style={styles.text}>Comandes i cobraments de les festes.</Text>
      </View>
    </SafeAreaView>
  );
}

const useStyles = makeStyles((theme) => ({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: theme.colors.bg,
  },
  card: {
    maxWidth: 360,
    paddingHorizontal: 28,
    paddingVertical: 32,
    borderRadius: theme.radii.card,
    backgroundColor: theme.colors.catMix,
    boxShadow: boxShadow(theme.shadows.card),
  },
  title: {
    marginBottom: 8,
    color: theme.colors.primary,
    fontFamily: fontFamily('display', 800),
    fontSize: 40,
    textAlign: 'center',
  },
  text: {
    color: theme.colors.text2,
    fontFamily: fontFamily('body', 600),
    fontSize: 17,
    textAlign: 'center',
  },
}));
