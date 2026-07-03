# Auth Demo

Expo SDK 57 OIDC public-client demo using `expo-auth-session`.

## Configure

Copy `.env.example` to `.env.local` and point the values at your OIDC provider:

```sh
EXPO_PUBLIC_OIDC_ISSUER=http://localhost:3000
EXPO_PUBLIC_OIDC_CLIENT_ID=auth-demo
EXPO_PUBLIC_OIDC_SCOPES=openid profile email offline_access
EXPO_PUBLIC_OIDC_REDIRECT_URI=http://localhost:5173/
```

Register the app as a public client in the provider. The provider must support authorization code with PKCE and allow the redirect URI the app sends.

For web, use the exact whitelisted app origin:

```text
http://localhost:5173/
https://main.d2bof51k6dpw4m.amplifyapp.com/
https://dev.hr-dashboard.insightt.io/
```

Set `EXPO_PUBLIC_OIDC_REDIRECT_URI` to the exact URL for the environment you are running. If it is omitted on web, Expo will use the current app origin.

For native development builds, allow this custom-scheme URI:

```text
authdemo://callback
```

Do not configure a client secret for the Expo app.

## Run

```sh
npm run web
```

For native redirect testing, use a development build rather than Expo Go because OAuth/OIDC redirects require a custom app scheme.
