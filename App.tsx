import { StatusBar } from "expo-status-bar";
import * as AuthSession from "expo-auth-session";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

WebBrowser.maybeCompleteAuthSession();

const AUTH_STATE_KEY = "auth-demo.oidc-session.v1";
const DEFAULT_SCOPES = "openid profile email offline_access";
const DEFAULT_WEB_REDIRECT_URI = "http://localhost:5173/";
const REDIRECT_SCHEME = "authdemo";
const REDIRECT_PATH = "callback";
const USE_EPHEMERAL_AUTH_SESSION = false;

type StoredAuthState = {
  token: AuthSession.TokenResponseConfig;
  userInfo: Record<string, unknown> | null;
};

type LocalStorageLike = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

type WorkflowCard = {
  count: string;
  label: string;
  status: "Active" | "Synced" | "Ready";
  tone: "blue" | "green" | "rose";
};

type AuthScreenVariant = "loading" | "failed" | "signedOut" | "error";

type AuthScreenContent = {
  buttonLabel: string;
  description: string;
  eyebrow: string;
  title: string;
  variant: AuthScreenVariant;
};

const SIGN_IN_CANCELLED_MESSAGE = "Sign in was not completed.";
const SIGNED_OUT_MESSAGE = "Signed out.";

const logo = require("./assets/logo.png");

const workflowCards: WorkflowCard[] = [
  { count: "24", label: "Open roles", status: "Active", tone: "blue" },
  { count: "118", label: "Candidates", status: "Synced", tone: "green" },
  { count: "9", label: "Interviews", status: "Ready", tone: "rose" },
];

const activityItems = [
  "OIDC session restored securely",
  "Candidate pipeline synced",
  "Hiring workspace ready",
];

function getWebStorage(): LocalStorageLike | null {
  const storage = (globalThis as { localStorage?: LocalStorageLike })
    .localStorage;
  return storage ?? null;
}

async function readStoredAuthState(): Promise<StoredAuthState | null> {
  const value =
    Platform.OS === "web"
      ? (getWebStorage()?.getItem(AUTH_STATE_KEY) ?? null)
      : await SecureStore.getItemAsync(AUTH_STATE_KEY);

  if (!value) {
    return null;
  }

  try {
    return JSON.parse(value) as StoredAuthState;
  } catch {
    return null;
  }
}

async function writeStoredAuthState(state: StoredAuthState): Promise<void> {
  const value = JSON.stringify(state);

  if (Platform.OS === "web") {
    getWebStorage()?.setItem(AUTH_STATE_KEY, value);
    return;
  }

  await SecureStore.setItemAsync(AUTH_STATE_KEY, value);
}

async function clearStoredAuthState(): Promise<void> {
  if (Platform.OS === "web") {
    getWebStorage()?.removeItem(AUTH_STATE_KEY);
    return;
  }

  await SecureStore.deleteItemAsync(AUTH_STATE_KEY);
}

function splitScopes(value: string | undefined): string[] {
  return (value || DEFAULT_SCOPES)
    .split(/\s+/)
    .map((scope) => scope.trim())
    .filter(Boolean);
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function getProfileLabel(userInfo: Record<string, unknown> | null): string {
  if (!userInfo) {
    return "Team member";
  }

  const name = userInfo.name ?? userInfo.preferred_username ?? userInfo.email;
  return typeof name === "string" && name.trim() ? name : "Team member";
}

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function getRedirectUri(): string {
  const configuredRedirectUri = process.env.EXPO_PUBLIC_OIDC_REDIRECT_URI;

  if (configuredRedirectUri) {
    return configuredRedirectUri;
  }

  if (Platform.OS === "web") {
    const host = globalThis.location?.hostname;

    if (host === "localhost" || host === "127.0.0.1") {
      return DEFAULT_WEB_REDIRECT_URI;
    }

    return AuthSession.makeRedirectUri();
  }

  return AuthSession.makeRedirectUri({
    scheme: REDIRECT_SCHEME,
    path: REDIRECT_PATH,
  });
}

function buildProviderLogoutUrl({
  clientId,
  discovery,
  redirectUri,
  token,
}: {
  clientId: string | undefined;
  discovery: AuthSession.DiscoveryDocument | null;
  redirectUri: string;
  token: AuthSession.TokenResponse | null;
}): string | null {
  if (!discovery?.endSessionEndpoint) {
    return null;
  }

  const logoutUrl = new URL(discovery.endSessionEndpoint);

  if (token?.idToken) {
    logoutUrl.searchParams.set("id_token_hint", token.idToken);
  }

  if (clientId) {
    logoutUrl.searchParams.set("client_id", clientId);
  }

  logoutUrl.searchParams.set("post_logout_redirect_uri", redirectUri);

  return logoutUrl.toString();
}

function getAuthScreenContent(
  error: string | null,
  isBusy: boolean,
): AuthScreenContent {
  if (!error) {
    return {
      buttonLabel: "Try again",
      description: isBusy
        ? "Preparing the secure browser sign-in for your workspace."
        : "Opening the secure browser sign-in now.",
      eyebrow: "Secure sign in",
      title: isBusy ? "Getting things ready" : "Opening sign in",
      variant: "loading",
    };
  }

  if (error === SIGN_IN_CANCELLED_MESSAGE) {
    return {
      buttonLabel: "Try again",
      description:
        "The browser pop-up was closed before sign in finished. Press Try again to reopen it and continue.",
      eyebrow: "Browser closed",
      title: "Sign in was not completed",
      variant: "failed",
    };
  }

  if (error === SIGNED_OUT_MESSAGE || error.startsWith("Signed out locally")) {
    return {
      buttonLabel: "Sign in again",
      description:
        "Your session was cleared from this app. Press Sign in again when you are ready to continue.",
      eyebrow: "Session ended",
      title: "You are signed out",
      variant: "signedOut",
    };
  }

  return {
    buttonLabel: "Try again",
    description: `${error} Press Try again to open secure sign in again.`,
    eyebrow: "Needs attention",
    title: "Sign in needs another try",
    variant: "error",
  };
}

function AuthScreen({
  canRetry,
  content,
  isBusy,
  onRetry,
}: {
  canRetry: boolean;
  content: AuthScreenContent;
  isBusy: boolean;
  onRetry: () => void;
}) {
  const statusStyle = {
    error: styles.authStatusError,
    failed: styles.authStatusFailed,
    loading: styles.authStatusLoading,
    signedOut: styles.authStatusSignedOut,
  }[content.variant];
  const statusIconStyle = {
    error: styles.authStatusIconError,
    failed: styles.authStatusIconFailed,
    loading: styles.authStatusIconLoading,
    signedOut: styles.authStatusIconSignedOut,
  }[content.variant];
  const statusTextStyle = {
    error: styles.authStatusTextError,
    failed: styles.authStatusTextFailed,
    loading: styles.authStatusTextLoading,
    signedOut: styles.authStatusTextSignedOut,
  }[content.variant];
  const statusMark = content.variant === "signedOut" ? "i" : "!";

  return (
    <SafeAreaView style={styles.authScreen}>
      <StatusBar style="dark" />
      <View style={styles.authCard}>
        <Image
          accessibilityLabel="Insightt"
          source={logo}
          style={styles.authLogo}
        />
        <View style={[styles.authStatusBadge, statusStyle]}>
          {content.variant === "loading" || isBusy ? (
            <ActivityIndicator color="#0867ff" size="small" />
          ) : (
            <View style={[styles.authStatusIcon, statusIconStyle]}>
              <Text style={styles.authStatusIconText}>{statusMark}</Text>
            </View>
          )}
          <Text style={[styles.authEyebrow, statusTextStyle]}>
            {content.eyebrow}
          </Text>
        </View>
        <Text style={styles.authTitle}>{content.title}</Text>
        <Text style={styles.authMessage}>{content.description}</Text>
        {canRetry ? (
          <Pressable
            accessibilityRole="button"
            disabled={isBusy}
            onPress={onRetry}
            style={({ pressed }) => [
              styles.retryButton,
              (pressed || isBusy) && styles.buttonPressed,
            ]}
          >
            <Text style={styles.retryButtonText}>{content.buttonLabel}</Text>
          </Pressable>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

function DemoAppScreen({
  onSignOut,
  userInfo,
}: {
  onSignOut: () => void;
  userInfo: Record<string, unknown> | null;
}) {
  const { width } = useWindowDimensions();
  const isCompact = width < 860;
  const profileName = getProfileLabel(userInfo);

  return (
    <SafeAreaView style={styles.appRoot}>
      <StatusBar style="dark" />
      <View style={styles.topBar}>
        <Image
          accessibilityLabel="Insightt"
          source={logo}
          style={styles.topLogo}
        />
        <View style={styles.topActions}>
          <View style={styles.iconButton}>
            <Text style={styles.iconButtonText}>●</Text>
          </View>
          <View style={styles.profileAvatar}>
            <Text style={styles.profileAvatarText}>
              {getInitials(profileName)}
            </Text>
          </View>
          {isCompact ? null : (
            <Text numberOfLines={1} style={styles.profileName}>
              {profileName}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={onSignOut}
            style={({ pressed }) => [
              styles.signOutButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Text style={styles.signOutText}>Sign out</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.shell}>
        <ScrollView
          contentContainerStyle={[
            styles.content,
            isCompact && styles.contentCompact,
          ]}
          horizontal={false}
          showsVerticalScrollIndicator={false}
        >
          <View
            style={[
              styles.welcomePanel,
              isCompact && styles.welcomePanelCompact,
            ]}
          >
            <View style={styles.welcomeCopy}>
              <Text style={styles.kickerText}>Signed in</Text>
              <Text style={styles.welcomeTitle}>Welcome back</Text>
              <Text style={styles.welcomeText}>
                Your HR workspace is connected and ready for this demo session.
              </Text>
            </View>
            <View style={styles.sessionPill}>
              <View style={styles.sessionDot} />
              <Text style={styles.sessionPillText}>Secure session active</Text>
            </View>
          </View>

          <View style={styles.workspaceGrid}>
            {workflowCards.map((card) => (
              <View key={card.label} style={styles.workspaceCard}>
                <View
                  style={[styles.cardMark, styles[`cardMark_${card.tone}`]]}
                />
                <Text style={styles.workspaceCount}>{card.count}</Text>
                <Text style={styles.workspaceLabel}>{card.label}</Text>
                <View style={styles.cardStatus}>
                  <Text style={styles.cardStatusText}>{card.status}</Text>
                </View>
              </View>
            ))}
          </View>

          <View
            style={[styles.detailGrid, isCompact && styles.detailGridCompact]}
          >
            <View style={styles.detailPanel}>
              <Text style={styles.sectionTitle}>Session</Text>
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Provider</Text>
                <Text style={styles.detailValue}>OIDC public client</Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Profile</Text>
                <Text numberOfLines={1} style={styles.detailValue}>
                  {profileName}
                </Text>
              </View>
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Access</Text>
                <Text style={styles.detailValue}>Stored locally</Text>
              </View>
            </View>

            <View style={styles.detailPanel}>
              <Text style={styles.sectionTitle}>Activity</Text>
              {activityItems.map((item) => (
                <View key={item} style={styles.activityItem}>
                  <View style={styles.activityDot} />
                  <Text style={styles.activityText}>{item}</Text>
                </View>
              ))}
            </View>
          </View>

          <View style={[styles.ctaBand, isCompact && styles.ctaBandCompact]}>
            <View>
              <Text style={styles.ctaTitle}>Demo workspace ready</Text>
              <Text style={styles.ctaText}>
                Authentication is complete. Use sign out to reset the flow.
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={onSignOut}
              style={({ pressed }) => [
                styles.primaryAction,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text style={styles.primaryActionText}>Sign out</Text>
            </Pressable>
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  const issuer = process.env.EXPO_PUBLIC_OIDC_ISSUER;
  const clientId = process.env.EXPO_PUBLIC_OIDC_CLIENT_ID;
  const scopes = useMemo(
    () => splitScopes(process.env.EXPO_PUBLIC_OIDC_SCOPES),
    [],
  );
  const redirectUri = useMemo(() => getRedirectUri(), []);

  const hasTriedAutoSignInRef = useRef(false);
  const [discovery, setDiscovery] =
    useState<AuthSession.DiscoveryDocument | null>(null);
  const [token, setToken] = useState<AuthSession.TokenResponse | null>(null);
  const [userInfo, setUserInfo] = useState<Record<string, unknown> | null>(
    null,
  );
  const [isLoadingDiscovery, setIsLoadingDiscovery] = useState(false);
  const [isRestoringSession, setIsRestoringSession] = useState(true);
  const [isExchanging, setIsExchanging] = useState(false);
  const [isPrompting, setIsPrompting] = useState(false);
  const [discoveryAttempt, setDiscoveryAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const isConfigured = Boolean(issuer && clientId);

  const [request, response, promptAsync] = AuthSession.useAuthRequest(
    {
      clientId: clientId || "missing-client-id",
      codeChallengeMethod: AuthSession.CodeChallengeMethod.S256,
      redirectUri,
      responseType: AuthSession.ResponseType.Code,
      scopes,
      usePKCE: true,
    },
    discovery,
  );

  const loadUserInfo = useCallback(
    async (nextToken: AuthSession.TokenResponse) => {
      if (!discovery?.userInfoEndpoint) {
        return null;
      }

      return AuthSession.fetchUserInfoAsync(
        { accessToken: nextToken.accessToken },
        { userInfoEndpoint: discovery.userInfoEndpoint },
      );
    },
    [discovery],
  );

  const storeSession = useCallback(
    async (
      nextToken: AuthSession.TokenResponse,
      nextUserInfo: Record<string, unknown> | null,
    ) => {
      await writeStoredAuthState({
        token: nextToken.getRequestConfig(),
        userInfo: nextUserInfo,
      });
    },
    [],
  );

  useEffect(() => {
    let isMounted = true;

    async function discover() {
      if (!issuer) {
        setDiscovery(null);
        setError("OIDC issuer is not configured.");
        return;
      }

      setIsLoadingDiscovery(true);
      setError(null);

      try {
        const nextDiscovery = await AuthSession.fetchDiscoveryAsync(issuer);

        if (isMounted) {
          setDiscovery(nextDiscovery);
        }
      } catch (nextError) {
        if (isMounted) {
          setDiscovery(null);
          setError(
            `Could not load OIDC discovery: ${getErrorMessage(nextError)}`,
          );
        }
      } finally {
        if (isMounted) {
          setIsLoadingDiscovery(false);
        }
      }
    }

    discover();

    return () => {
      isMounted = false;
    };
  }, [issuer, discoveryAttempt]);

  useEffect(() => {
    let isMounted = true;

    async function restoreSession() {
      const storedState = await readStoredAuthState();

      if (!isMounted) {
        return;
      }

      if (storedState) {
        setToken(new AuthSession.TokenResponse(storedState.token));
        setUserInfo(storedState.userInfo);
      }

      setIsRestoringSession(false);
    }

    restoreSession();

    return () => {
      isMounted = false;
    };
  }, []);

  const signIn = useCallback(async () => {
    if (!request || !discovery) {
      setError("Authentication is still getting ready. Please try again.");
      return;
    }

    setIsPrompting(true);
    setError(null);

    try {
      await promptAsync({
        preferEphemeralSession: USE_EPHEMERAL_AUTH_SESSION,
      });
    } catch (nextError) {
      setError(`Could not start sign in: ${getErrorMessage(nextError)}`);
    } finally {
      setIsPrompting(false);
    }
  }, [discovery, promptAsync, request]);

  const retryAuth = useCallback(() => {
    if (!isConfigured) {
      setError("OIDC issuer or client ID is not configured.");
      return;
    }

    if (!discovery || !request) {
      hasTriedAutoSignInRef.current = false;
      setError(null);
      setDiscovery(null);
      setDiscoveryAttempt((attempt) => attempt + 1);
      return;
    }

    signIn();
  }, [discovery, isConfigured, request, signIn]);

  useEffect(() => {
    if (
      token ||
      isRestoringSession ||
      isLoadingDiscovery ||
      isPrompting ||
      hasTriedAutoSignInRef.current
    ) {
      return;
    }

    if (!isConfigured) {
      setError("OIDC issuer or client ID is not configured.");
      return;
    }

    if (!discovery || !request) {
      return;
    }

    hasTriedAutoSignInRef.current = true;
    signIn();
  }, [
    discovery,
    isConfigured,
    isLoadingDiscovery,
    isPrompting,
    isRestoringSession,
    request,
    signIn,
    token,
  ]);

  useEffect(() => {
    let isMounted = true;

    async function exchangeCode() {
      if (
        response?.type !== "success" ||
        !discovery?.tokenEndpoint ||
        !clientId
      ) {
        return;
      }

      const code = response.params.code;

      if (!code) {
        setError("OIDC provider did not return an authorization code.");
        return;
      }

      setIsExchanging(true);
      setError(null);

      try {
        const nextToken = await AuthSession.exchangeCodeAsync(
          {
            clientId,
            code,
            extraParams: request?.codeVerifier
              ? {
                  code_verifier: request.codeVerifier,
                }
              : undefined,
            redirectUri,
            scopes,
          },
          { tokenEndpoint: discovery.tokenEndpoint },
        );
        const nextUserInfo = await loadUserInfo(nextToken);

        if (isMounted) {
          setToken(nextToken);
          setUserInfo(nextUserInfo);
          await storeSession(nextToken, nextUserInfo);
        }
      } catch (nextError) {
        if (isMounted) {
          setError(`OIDC token exchange failed: ${getErrorMessage(nextError)}`);
        }
      } finally {
        if (isMounted) {
          setIsExchanging(false);
        }
      }
    }

    exchangeCode();

    return () => {
      isMounted = false;
    };
  }, [
    clientId,
    discovery,
    loadUserInfo,
    redirectUri,
    request,
    response,
    scopes,
    storeSession,
  ]);

  useEffect(() => {
    if (response?.type === "error") {
      setError(response.error?.message ?? "OIDC authorization was rejected.");
      return;
    }

    if (response?.type === "dismiss" || response?.type === "cancel") {
      setError(SIGN_IN_CANCELLED_MESSAGE);
    }
  }, [response]);

  const signOut = useCallback(async () => {
    const logoutUrl = buildProviderLogoutUrl({
      clientId,
      discovery,
      redirectUri,
      token,
    });

    setToken(null);
    setUserInfo(null);
    setError(SIGNED_OUT_MESSAGE);
    hasTriedAutoSignInRef.current = true;

    const clearSession = clearStoredAuthState();
    const providerLogout = logoutUrl
      ? WebBrowser.openAuthSessionAsync(logoutUrl, redirectUri, {
          preferEphemeralSession: USE_EPHEMERAL_AUTH_SESSION,
        })
      : null;

    await clearSession;

    if (!providerLogout) {
      return;
    }

    try {
      await providerLogout;
    } catch (nextError) {
      setError(
        `Signed out locally, but provider logout failed: ${getErrorMessage(
          nextError,
        )}`,
      );
    }
  }, [clientId, discovery, redirectUri, token]);

  if (token) {
    return <DemoAppScreen onSignOut={signOut} userInfo={userInfo} />;
  }

  const isBusy =
    isRestoringSession || isLoadingDiscovery || isExchanging || isPrompting;
  const canRetry = Boolean(error) && !isBusy;
  const authContent = getAuthScreenContent(error, isBusy);

  return (
    <AuthScreen
      canRetry={canRetry}
      content={authContent}
      isBusy={isBusy}
      onRetry={retryAuth}
    />
  );
}

const styles = StyleSheet.create({
  actionChip: {
    backgroundColor: "#dbeafe",
    borderRadius: 4,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  actionChipText: {
    color: "#0067ff",
    fontSize: 13,
    fontWeight: "700",
  },
  appRoot: {
    backgroundColor: "#fff",
    flex: 1,
  },
  applicationRow: {
    backgroundColor: "#fff",
    borderRadius: 8,
    marginBottom: 8,
    overflow: "hidden",
    width: 1110,
  },
  assigneeBubble: {
    alignItems: "center",
    backgroundColor: "#26324a",
    borderColor: "#fff",
    borderRadius: 12,
    borderWidth: 2,
    height: 28,
    justifyContent: "center",
    width: 28,
  },
  assigneeBubbleMore: {
    backgroundColor: "#0867ff",
    width: 34,
  },
  assigneeBubbleOverlap: {
    marginLeft: -8,
  },
  assigneeStack: {
    flexDirection: "row",
  },
  assigneeText: {
    color: "#fff",
    fontSize: 10,
    fontWeight: "800",
  },
  assigneeCell: {
    width: 118,
  },
  authCard: {
    alignItems: "center",
    gap: 14,
    maxWidth: 420,
    paddingHorizontal: 26,
    width: "100%",
  },
  authEyebrow: {
    fontSize: 13,
    fontWeight: "900",
  },
  authLogo: {
    height: 66,
    marginBottom: 8,
    resizeMode: "contain",
    width: 218,
  },
  authMessage: {
    color: "#6f7288",
    fontSize: 15,
    fontWeight: "700",
    lineHeight: 22,
    maxWidth: 360,
    textAlign: "center",
  },
  authScreen: {
    alignItems: "center",
    backgroundColor: "#f7f7fb",
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  authStatusBadge: {
    alignItems: "center",
    borderRadius: 999,
    flexDirection: "row",
    gap: 8,
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  authStatusError: {
    backgroundColor: "#fff1f1",
  },
  authStatusFailed: {
    backgroundColor: "#fff1f1",
  },
  authStatusIcon: {
    alignItems: "center",
    borderRadius: 10,
    height: 20,
    justifyContent: "center",
    width: 20,
  },
  authStatusIconError: {
    backgroundColor: "#ff4d5d",
  },
  authStatusIconFailed: {
    backgroundColor: "#ff4d5d",
  },
  authStatusIconLoading: {
    backgroundColor: "#0867ff",
  },
  authStatusIconSignedOut: {
    backgroundColor: "#0867ff",
  },
  authStatusIconText: {
    color: "#fff",
    fontSize: 13,
    fontWeight: "900",
    lineHeight: 17,
  },
  authStatusLoading: {
    backgroundColor: "#eaf2ff",
  },
  authStatusSignedOut: {
    backgroundColor: "#eaf2ff",
  },
  authStatusTextError: {
    color: "#d72f45",
  },
  authStatusTextFailed: {
    color: "#d72f45",
  },
  authStatusTextLoading: {
    color: "#0867ff",
  },
  authStatusTextSignedOut: {
    color: "#0867ff",
  },
  authTitle: {
    color: "#292a38",
    fontSize: 26,
    fontWeight: "900",
    lineHeight: 32,
    maxWidth: 360,
    textAlign: "center",
  },
  avatar: {
    alignItems: "center",
    backgroundColor: "#e2e8f0",
    borderRadius: 8,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  avatarText: {
    color: "#26324a",
    fontSize: 12,
    fontWeight: "800",
  },
  buttonPressed: {
    opacity: 0.58,
  },
  activityDot: {
    backgroundColor: "#0867ff",
    borderRadius: 4,
    height: 8,
    marginTop: 6,
    width: 8,
  },
  activityItem: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 10,
    paddingVertical: 8,
  },
  activityText: {
    color: "#555873",
    flex: 1,
    fontSize: 14,
    fontWeight: "700",
    lineHeight: 20,
  },
  cardMark: {
    borderRadius: 8,
    height: 32,
    marginBottom: 18,
    transform: [{ rotate: "45deg" }],
    width: 32,
  },
  cardMark_blue: {
    backgroundColor: "#0867ff",
  },
  cardMark_green: {
    backgroundColor: "#00c48c",
  },
  cardMark_rose: {
    backgroundColor: "#ff8ba7",
  },
  cardStatus: {
    alignSelf: "flex-start",
    backgroundColor: "#dbeafe",
    borderRadius: 5,
    marginTop: 18,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  cardStatusText: {
    color: "#0067ff",
    fontSize: 13,
    fontWeight: "800",
  },
  candidateCell: {
    width: 164,
  },
  candidateCopy: {
    flex: 1,
    gap: 2,
  },
  candidateLocation: {
    color: "#777991",
    fontSize: 13,
    fontWeight: "500",
  },
  candidateName: {
    color: "#2b2b38",
    fontSize: 15,
    fontWeight: "800",
  },
  cell: {
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  content: {
    paddingBottom: 28,
    paddingHorizontal: 30,
    paddingTop: 30,
  },
  contentCompact: {
    paddingHorizontal: 16,
    paddingTop: 18,
  },
  ctaBand: {
    alignItems: "center",
    backgroundColor: "#fff",
    borderRadius: 14,
    flexDirection: "row",
    gap: 18,
    justifyContent: "space-between",
    marginTop: 18,
    padding: 20,
    width: "100%",
  },
  ctaBandCompact: {
    alignItems: "stretch",
    flexDirection: "column",
  },
  ctaText: {
    color: "#777991",
    fontSize: 14,
    fontWeight: "600",
    lineHeight: 20,
  },
  ctaTitle: {
    color: "#2b2b38",
    fontSize: 18,
    fontWeight: "900",
    marginBottom: 4,
  },
  detailGrid: {
    flexDirection: "row",
    gap: 18,
    marginTop: 18,
    width: "100%",
  },
  detailGridCompact: {
    flexDirection: "column",
  },
  detailLabel: {
    color: "#777991",
    fontSize: 13,
    fontWeight: "800",
  },
  detailPanel: {
    backgroundColor: "#fff",
    borderRadius: 14,
    flex: 1,
    padding: 20,
  },
  detailRow: {
    borderTopColor: "#ececf4",
    borderTopWidth: 1,
    gap: 4,
    paddingVertical: 12,
  },
  detailValue: {
    color: "#2b2b38",
    fontSize: 15,
    fontWeight: "800",
  },
  experienceCell: {
    color: "#2b2b38",
    fontSize: 14,
    fontWeight: "800",
    width: 140,
  },
  footer: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 2,
    paddingTop: 16,
    width: 1110,
  },
  footerLink: {
    color: "#0867ff",
    fontSize: 13,
    fontWeight: "600",
  },
  footerText: {
    color: "#2b2b38",
    fontSize: 13,
    fontWeight: "600",
  },
  iconButton: {
    alignItems: "center",
    backgroundColor: "#e4e5ef",
    borderRadius: 16,
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  iconButtonText: {
    color: "#2b2b38",
    fontSize: 14,
  },
  kickerText: {
    color: "#0867ff",
    fontSize: 13,
    fontWeight: "900",
    textTransform: "uppercase",
  },
  metaLabel: {
    color: "#777991",
    fontWeight: "800",
  },
  metaText: {
    color: "#777991",
    fontSize: 13,
    fontWeight: "600",
  },
  moreAction: {
    color: "#777991",
    fontSize: 24,
    fontWeight: "800",
    paddingHorizontal: 12,
  },
  navBadge: {
    alignItems: "center",
    backgroundColor: "#ff4d5d",
    borderRadius: 8,
    height: 16,
    justifyContent: "center",
    marginLeft: "auto",
    minWidth: 16,
  },
  navBadgeText: {
    color: "#fff",
    fontSize: 10,
    fontWeight: "800",
  },
  navGroup: {
    backgroundColor: "#fff",
    borderRadius: 14,
    gap: 8,
    padding: 10,
  },
  navIcon: {
    alignItems: "center",
    backgroundColor: "#f1f1f8",
    borderRadius: 12,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  navIconActive: {
    backgroundColor: "#0867ff",
  },
  navIconText: {
    color: "#7d7f98",
    fontSize: 15,
    fontWeight: "800",
  },
  navIconTextActive: {
    color: "#fff",
  },
  navLabel: {
    color: "#777991",
    flex: 1,
    fontSize: 15,
    fontWeight: "800",
  },
  navLabelActive: {
    color: "#0867ff",
  },
  navLink: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 12,
    minHeight: 54,
    paddingHorizontal: 10,
  },
  navLinkActive: {
    backgroundColor: "#c8ddff",
  },
  notesCell: {
    color: "#0067ff",
    fontSize: 14,
    fontWeight: "800",
    width: 122,
  },
  pageHeader: {
    alignItems: "flex-start",
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 28,
    width: 1110,
  },
  pageHeaderCompact: {
    gap: 18,
  },
  pageTitle: {
    color: "#2b2b38",
    fontSize: 40,
    fontWeight: "900",
  },
  positionCell: {
    color: "#2b2b38",
    fontSize: 15,
    fontWeight: "800",
    width: 192,
  },
  postActions: {
    gap: 8,
  },
  postButton: {
    alignItems: "center",
    backgroundColor: "#fff",
    borderRadius: 8,
    height: 40,
    justifyContent: "center",
    paddingHorizontal: 18,
  },
  postButtonRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "flex-end",
  },
  postButtonText: {
    color: "#0067ff",
    fontSize: 13,
    fontWeight: "800",
  },
  postLabel: {
    color: "#777991",
    fontSize: 13,
    fontWeight: "800",
  },
  primaryIconButton: {
    alignItems: "center",
    backgroundColor: "#0867ff",
    borderRadius: 12,
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  primaryIconText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "900",
  },
  primaryAction: {
    alignItems: "center",
    backgroundColor: "#0867ff",
    borderRadius: 8,
    justifyContent: "center",
    minHeight: 42,
    paddingHorizontal: 18,
  },
  primaryActionText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "900",
  },
  profileAvatar: {
    alignItems: "center",
    backgroundColor: "#1f2937",
    borderRadius: 20,
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  profileAvatarText: {
    color: "#fff",
    fontSize: 12,
    fontWeight: "900",
  },
  profileName: {
    color: "#2b2b38",
    fontSize: 14,
    fontWeight: "900",
    maxWidth: 120,
  },
  rankBadge: {
    alignItems: "center",
    borderRadius: 8,
    height: 30,
    justifyContent: "center",
    transform: [{ rotate: "45deg" }],
    width: 30,
  },
  rankBadge_gold: {
    backgroundColor: "#f7c948",
  },
  rankBadge_green: {
    backgroundColor: "#27d980",
  },
  rankBadge_rose: {
    backgroundColor: "#ff8ba7",
  },
  rankBadgeInner: {
    backgroundColor: "#2b2b38",
    borderRadius: 4,
    height: 18,
    width: 18,
  },
  rankCell: {
    alignItems: "center",
    width: 154,
  },
  retryButton: {
    alignItems: "center",
    backgroundColor: "#0867ff",
    borderRadius: 12,
    justifyContent: "center",
    marginTop: 6,
    minHeight: 50,
    minWidth: 178,
    paddingHorizontal: 24,
  },
  retryButtonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "900",
  },
  sectionTitle: {
    color: "#2b2b38",
    fontSize: 18,
    fontWeight: "900",
    marginBottom: 12,
  },
  sessionDot: {
    backgroundColor: "#00c48c",
    borderRadius: 5,
    height: 10,
    width: 10,
  },
  sessionPill: {
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#e9fbf5",
    borderRadius: 8,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  sessionPillText: {
    color: "#00a979",
    fontSize: 13,
    fontWeight: "900",
  },
  rowActions: {
    flexDirection: "row",
    gap: 6,
    marginLeft: "auto",
  },
  rowMain: {
    alignItems: "center",
    borderBottomColor: "#dfe1ea",
    borderBottomWidth: 1,
    flexDirection: "row",
    height: 69,
  },
  rowMeta: {
    alignItems: "center",
    flexDirection: "row",
    gap: 24,
    minHeight: 49,
    paddingHorizontal: 12,
  },
  shell: {
    backgroundColor: "#f2f2f8",
    flex: 1,
  },
  sidebar: {
    justifyContent: "space-between",
    paddingBottom: 30,
    paddingLeft: 30,
    paddingTop: 30,
    width: 270,
  },
  sidebarCompact: {
    gap: 14,
    paddingBottom: 0,
    paddingRight: 30,
    width: "100%",
  },
  signOutButton: {
    alignItems: "center",
    borderColor: "#d8dbea",
    borderRadius: 8,
    borderWidth: 1,
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  signOutText: {
    color: "#555873",
    fontSize: 13,
    fontWeight: "800",
  },
  statusCell: {
    width: 182,
  },
  statusPill: {
    alignSelf: "flex-start",
    backgroundColor: "#dbeafe",
    borderRadius: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  statusPillHold: {
    backgroundColor: "#d5f8ef",
  },
  statusPillRejected: {
    backgroundColor: "#fee2e2",
  },
  statusText: {
    color: "#0067ff",
    fontSize: 14,
    fontWeight: "700",
  },
  statusTextHold: {
    color: "#00a979",
  },
  statusTextRejected: {
    color: "#ff3b4f",
  },
  table: {
    minWidth: 1110,
  },
  tableHeader: {
    alignItems: "center",
    flexDirection: "row",
    height: 36,
    paddingHorizontal: 12,
    width: 1110,
  },
  tableHeaderText: {
    color: "#7d7f98",
    fontSize: 12,
    fontWeight: "900",
  },
  topActions: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    minWidth: 0,
  },
  topBar: {
    alignItems: "center",
    backgroundColor: "#fff",
    flexDirection: "row",
    minHeight: 64,
    justifyContent: "space-between",
    paddingHorizontal: 18,
  },
  topLogo: {
    height: 34,
    resizeMode: "contain",
    width: 142,
  },
  welcomeCopy: {
    flex: 1,
    gap: 8,
  },
  welcomePanel: {
    alignItems: "flex-start",
    backgroundColor: "#fff",
    borderRadius: 14,
    flexDirection: "row",
    gap: 18,
    justifyContent: "space-between",
    padding: 24,
    width: "100%",
  },
  welcomePanelCompact: {
    flexDirection: "column",
    padding: 20,
  },
  welcomeText: {
    color: "#777991",
    fontSize: 15,
    fontWeight: "600",
    lineHeight: 22,
  },
  welcomeTitle: {
    color: "#2b2b38",
    fontSize: 32,
    fontWeight: "900",
    lineHeight: 38,
  },
  workspaceCard: {
    backgroundColor: "#fff",
    borderRadius: 14,
    flex: 1,
    minWidth: 180,
    padding: 20,
  },
  workspaceCount: {
    color: "#2b2b38",
    fontSize: 36,
    fontWeight: "900",
  },
  workspaceGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 18,
    marginTop: 18,
    width: "100%",
  },
  workspaceLabel: {
    color: "#777991",
    fontSize: 14,
    fontWeight: "800",
    marginTop: 4,
  },
});
