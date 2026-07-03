import { StatusBar } from "expo-status-bar";
import * as AuthSession from "expo-auth-session";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

WebBrowser.maybeCompleteAuthSession();

const AUTH_STATE_KEY = "auth-demo.oidc-session.v1";
const DEFAULT_SCOPES = "openid profile email offline_access";
const REDIRECT_SCHEME = "authdemo";
const REDIRECT_PATH = "callback";

type StoredAuthState = {
  token: AuthSession.TokenResponseConfig;
  userInfo: Record<string, unknown> | null;
};

type LocalStorageLike = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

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
    return "No profile loaded";
  }

  const name =
    userInfo.name ??
    userInfo.preferred_username ??
    userInfo.email ??
    userInfo.sub;
  return typeof name === "string" ? name : "Profile loaded";
}

function formatExpiry(token: AuthSession.TokenResponse | null): string {
  if (!token) {
    return "No token";
  }

  if (!token.expiresIn) {
    return "No expiration provided";
  }

  const expiresAt = new Date((token.issuedAt + token.expiresIn) * 1000);
  return expiresAt.toLocaleString();
}

function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function getRedirectUri(): string {
  const configuredRedirectUri = process.env.EXPO_PUBLIC_OIDC_REDIRECT_URI;

  if (configuredRedirectUri) {
    return configuredRedirectUri;
  }

  if (Platform.OS === "web") {
    console.log(
      `No redirect URI configured, using default for web: ${AuthSession.makeRedirectUri()}`,
    );
    return AuthSession.makeRedirectUri();
  }
  console.log(
    `No redirect URI configured, using default for native: ${REDIRECT_SCHEME}://${REDIRECT_PATH}`,
  );
  return AuthSession.makeRedirectUri({
    scheme: REDIRECT_SCHEME,
    path: REDIRECT_PATH,
  });
}

export default function App() {
  const issuer = process.env.EXPO_PUBLIC_OIDC_ISSUER;
  const clientId = process.env.EXPO_PUBLIC_OIDC_CLIENT_ID;
  const scopes = useMemo(
    () => splitScopes(process.env.EXPO_PUBLIC_OIDC_SCOPES),
    [],
  );
  const redirectUri = useMemo(() => getRedirectUri(), []);
  console.log("redirectUri", redirectUri);
  const [discovery, setDiscovery] =
    useState<AuthSession.DiscoveryDocument | null>(null);
  const [token, setToken] = useState<AuthSession.TokenResponse | null>(null);
  const [userInfo, setUserInfo] = useState<Record<string, unknown> | null>(
    null,
  );
  const [isLoadingDiscovery, setIsLoadingDiscovery] = useState(false);
  const [isExchanging, setIsExchanging] = useState(false);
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
  }, [issuer]);

  useEffect(() => {
    let isMounted = true;

    async function restoreSession() {
      const storedState = await readStoredAuthState();

      if (!storedState || !isMounted) {
        return;
      }

      setToken(new AuthSession.TokenResponse(storedState.token));
      setUserInfo(storedState.userInfo);
    }

    restoreSession();

    return () => {
      isMounted = false;
    };
  }, []);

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
    }
  }, [response]);

  const signIn = useCallback(async () => {
    setError(null);
    await promptAsync();
  }, [promptAsync]);

  const signOut = useCallback(async () => {
    setToken(null);
    setUserInfo(null);
    setError(null);
    await clearStoredAuthState();
  }, []);

  const statusText = token
    ? `Signed in as ${getProfileLabel(userInfo)}`
    : isConfigured
      ? "Ready to sign in"
      : "Missing OIDC environment variables";
  const canSignIn =
    isConfigured && Boolean(discovery && request) && !isExchanging;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <StatusBar style="dark" />

      <View style={styles.header}>
        <Text style={styles.kicker}>OIDC public client</Text>
        <Text style={styles.title}>Auth Demo</Text>
        <Text style={styles.subtitle}>{statusText}</Text>
      </View>

      <View style={styles.panel}>
        <View style={styles.row}>
          <Text style={styles.label}>Issuer</Text>
          <Text style={styles.value}>
            {issuer || "Set EXPO_PUBLIC_OIDC_ISSUER"}
          </Text>
        </View>

        <View style={styles.row}>
          <Text style={styles.label}>Client ID</Text>
          <Text style={styles.value}>
            {clientId || "Set EXPO_PUBLIC_OIDC_CLIENT_ID"}
          </Text>
        </View>

        <View style={styles.row}>
          <Text style={styles.label}>Redirect URI</Text>
          <Text selectable style={styles.value}>
            {redirectUri}
          </Text>
        </View>

        <View style={styles.row}>
          <Text style={styles.label}>Scopes</Text>
          <Text style={styles.value}>{scopes.join(" ")}</Text>
        </View>
      </View>

      {error ? (
        <View style={[styles.panel, styles.errorPanel]}>
          <Text style={styles.errorTitle}>Authentication error</Text>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          disabled={!canSignIn}
          onPress={signIn}
          style={({ pressed }) => [
            styles.button,
            styles.primaryButton,
            (!canSignIn || pressed) && styles.buttonPressed,
          ]}
        >
          {isLoadingDiscovery || isExchanging ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.primaryButtonText}>
              {token ? "Sign in again" : "Sign in"}
            </Text>
          )}
        </Pressable>

        <Pressable
          accessibilityRole="button"
          disabled={!token}
          onPress={signOut}
          style={({ pressed }) => [
            styles.button,
            styles.secondaryButton,
            (!token || pressed) && styles.buttonPressed,
          ]}
        >
          <Text style={styles.secondaryButtonText}>Sign out</Text>
        </Pressable>
      </View>

      <View style={styles.panel}>
        <Text style={styles.sectionTitle}>Session</Text>
        <View style={styles.row}>
          <Text style={styles.label}>Access token</Text>
          <Text style={styles.value}>
            {token ? "Stored locally" : "Not available"}
          </Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Expires</Text>
          <Text style={styles.value}>{formatExpiry(token)}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>User info</Text>
          <Text selectable style={styles.codeValue}>
            {userInfo ? formatJson(userInfo) : "Not loaded"}
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: "row",
    gap: 12,
    width: "100%",
  },
  button: {
    alignItems: "center",
    borderRadius: 8,
    flex: 1,
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 16,
  },
  buttonPressed: {
    opacity: 0.58,
  },
  codeValue: {
    color: "#24313f",
    flex: 1,
    fontFamily: Platform.select({
      ios: "Menlo",
      android: "monospace",
      default: "monospace",
    }),
    fontSize: 12,
    lineHeight: 18,
  },
  container: {
    alignItems: "center",
    backgroundColor: "#f5f7fb",
    flexGrow: 1,
    gap: 16,
    justifyContent: "center",
    padding: 24,
  },
  errorPanel: {
    backgroundColor: "#fff4f2",
    borderColor: "#f3b5ad",
  },
  errorText: {
    color: "#8f2418",
    fontSize: 14,
    lineHeight: 20,
  },
  errorTitle: {
    color: "#64170f",
    fontSize: 15,
    fontWeight: "700",
  },
  header: {
    gap: 6,
    maxWidth: 680,
    width: "100%",
  },
  kicker: {
    color: "#2f6f68",
    fontSize: 13,
    fontWeight: "700",
    textTransform: "uppercase",
  },
  label: {
    color: "#607080",
    fontSize: 13,
    fontWeight: "700",
    width: 112,
  },
  panel: {
    backgroundColor: "#fff",
    borderColor: "#dce3ea",
    borderRadius: 8,
    borderWidth: 1,
    gap: 12,
    maxWidth: 680,
    padding: 16,
    width: "100%",
  },
  primaryButton: {
    backgroundColor: "#246bfe",
  },
  primaryButtonText: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
  },
  row: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 12,
  },
  secondaryButton: {
    backgroundColor: "#e7edf3",
  },
  secondaryButtonText: {
    color: "#25313f",
    fontSize: 16,
    fontWeight: "700",
  },
  sectionTitle: {
    color: "#17212b",
    fontSize: 18,
    fontWeight: "800",
  },
  subtitle: {
    color: "#465565",
    fontSize: 16,
    lineHeight: 22,
  },
  title: {
    color: "#101820",
    fontSize: 38,
    fontWeight: "800",
  },
  value: {
    color: "#24313f",
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
});
