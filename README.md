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

## Development build

Use a development build for native OAuth/OIDC testing instead of Expo Go. This
build uses the app's `authdemo` scheme, so the iOS sign-in prompt identifies the
app instead of Expo.

```sh
npm run ios:dev
npm run start:dev
```

For Android:

```sh
npm run android:dev
npm run start:dev
```

Keep this redirect URI registered with the provider for native development:

```text
authdemo://callback
```

For native redirect testing, use a development build rather than Expo Go because OAuth/OIDC redirects require a custom app scheme.

### iOS prompt mode

The demo auth flow is controlled by `USE_EPHEMERAL_AUTH_SESSION` in `App.tsx`.

- `true`: No prompt mode. The app requests an ephemeral auth session for sign in and sign out, which can reduce the iOS browser-sharing prompt.
- `false`: With prompt mode. The app uses the shared browser auth session, which can reuse provider/browser cookies but may show the iOS prompt.

Expo SDK 57 documents `preferEphemeralSession` as an iOS-only request, and whether it is honored depends on the user's browser and provider behavior.
