import { useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { devLoginEnabled, errorMessage } from '@/api';
import { useSignIn, type SignInState } from '@/auth/sign-in';
import { arrival, fade, listItem } from '@/motion';
import { t } from '@/strings';
import { makeStyles } from '@/theme';
import { Banner, Bubbles, Button, Card, Divider, Sticker, Text, TextField } from '@/ui';

/**
 * Sign-in (screens.md › Getting in): «Entra amb Google» for @barrakudesbegur.org accounts, «Entra amb el correu» for
 * external members' one-time code. Both open Cloudflare Access. While the API offers it, «Accés de revisió» opens a
 * username and password for the app stores' reviewers (ADR 0009). Local builds also get a dev login by email.
 */
export function SignInScreen(): ReactNode {
  const styles = useStyles();
  const { state, ready, signIn, devSignIn, reviewAvailable, reviewSignIn } = useSignIn();
  const [email, setEmail] = useState('');
  const working = state.kind === 'working';
  const failure = state.kind === 'failed' ? failureText(state) : undefined;

  return (
    <SafeAreaView style={styles.screen}>
      <Bubbles />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Animated.View entering={arrival.entering} style={styles.stickers} aria-hidden>
          <Sticker source="product-cervesa" size={86} tilt={-10} />
          <Sticker source="combination-combinat-gin-tonica" size={112} />
          <Sticker source="product-tall-de-pizza" size={86} tilt={10} />
        </Animated.View>
        <View style={styles.heading}>
          <Text variant="hero" size={44} align="center" accessibilityRole="header">
            {t.auth.title}
          </Text>
          <Text variant="body" size={17} tone="secondary" align="center">
            {t.auth.subtitle}
          </Text>
        </View>
        <Animated.View entering={listItem.entering} style={styles.actions}>
          <View style={styles.option}>
            <Button
              label={t.auth.google}
              variant="primary"
              icon="me"
              size="lg"
              loading={working}
              disabled={!ready}
              onPress={signIn}
            />
            <Text variant="sub" align="center">
              {t.auth.googleHint}
            </Text>
          </View>
          <View style={styles.option}>
            <Button label={t.auth.email} variant="plain" icon="mail" disabled={!ready || working} onPress={signIn} />
            <Text variant="sub" align="center">
              {t.auth.emailHint}
            </Text>
          </View>
          {failure === undefined ? null : (
            <Banner tone="bad" glyph="warning" title={t.errors.signIn} detail={failure} />
          )}
        </Animated.View>
        {reviewAvailable ? (
          <ReviewSignIn
            working={working}
            onSubmit={(username, password) => {
              reviewSignIn(username, password);
            }}
          />
        ) : null}
        {devLoginEnabled ? (
          <Card variant="flat" padding={16} style={styles.dev}>
            <Divider />
            <TextField
              label={t.auth.devEmail}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              inputMode="email"
              onSubmitEditing={() => {
                if (email.includes('@')) devSignIn(email.trim());
              }}
            />
            <Button
              label={t.auth.dev}
              variant="soft"
              icon="key"
              disabled={!email.includes('@') || working}
              onPress={() => {
                devSignIn(email.trim());
              }}
            />
          </Card>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function failureText(state: Extract<SignInState, { kind: 'failed' }>): string {
  if (state.error === 'cancelled') return t.auth.cancelled;
  if (state.review === true && state.error.status === 401) return t.auth.reviewWrong;
  return errorMessage(state.error);
}

/** The app stores' reviewer sign-in: a quiet link that opens a username and a password. */
function ReviewSignIn({
  working,
  onSubmit,
}: {
  readonly working: boolean;
  readonly onSubmit: (username: string, password: string) => void;
}): ReactNode {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const filled = username.trim() !== '' && password !== '';
  const submit = (): void => {
    if (filled && !working) onSubmit(username.trim(), password);
  };

  if (!open) {
    return (
      <Animated.View entering={fade.entering} style={styles.reviewLink}>
        <Button
          label={t.auth.review}
          variant="tint"
          size="sm"
          icon="key"
          disabled={working}
          onPress={() => {
            setOpen(true);
          }}
        />
      </Animated.View>
    );
  }
  return (
    <Animated.View entering={listItem.entering}>
      <Card variant="flat" padding={16} style={styles.review}>
        <Text variant="bodyStrong" size={15}>
          {t.auth.review}
        </Text>
        <Text variant="sub">{t.auth.reviewHint}</Text>
        <TextField
          label={t.auth.reviewUser}
          value={username}
          onChangeText={setUsername}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
          keyboardType="email-address"
          returnKeyType="next"
        />
        <TextField
          label={t.auth.reviewPassword}
          value={password}
          onChangeText={setPassword}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="current-password"
          textContentType="password"
          secureTextEntry
          returnKeyType="go"
          onSubmitEditing={submit}
        />
        <Button
          label={t.auth.reviewEnter}
          variant="primary"
          icon="key"
          loading={working}
          disabled={!filled}
          onPress={submit}
        />
      </Card>
    </Animated.View>
  );
}

const useStyles = makeStyles((theme) => ({
  screen: {
    flex: 1,
    backgroundColor: theme.colors.bg,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    alignSelf: 'center',
    width: '100%',
    maxWidth: 440,
    padding: theme.space.xxl,
    gap: theme.space.xxl,
  },
  stickers: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: theme.space.xs,
  },
  heading: {
    gap: theme.space.sm,
  },
  actions: {
    gap: theme.space.lg,
  },
  option: {
    gap: 6,
  },
  dev: {
    gap: theme.space.md,
    backgroundColor: 'transparent',
  },
  reviewLink: {
    alignItems: 'center',
  },
  review: {
    gap: theme.space.md,
  },
}));
