package io.github.lomogit.reader;

import android.accounts.Account;
import android.app.Activity;
import android.app.PendingIntent;

import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationClient;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.auth.api.identity.RevokeAccessRequest;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;

import java.util.Collections;
import java.util.List;

/**
 * Access to the app's hidden folder on the user's Google Drive, through Android's
 * own account picker and consent screen. Google allows no sign-in inside a WebView,
 * so the web page asks this plugin for an access token instead.
 *
 * The app is recognised by Google through its package name and signing certificate,
 * registered once by the developer; users only pick an account and agree.
 */
@CapacitorPlugin(name = "GoogleDriveAuth")
public class GoogleDriveAuthPlugin extends Plugin {

    private static final String DRIVE_APPDATA = "https://www.googleapis.com/auth/drive.appdata";
    private static final List<Scope> SCOPES = Collections.singletonList(new Scope(DRIVE_APPDATA));

    private ActivityResultLauncher<IntentSenderRequest> consent;
    /** The call waiting for the account picker or consent screen to close. */
    private PluginCall waiting;
    /** The account last authorised, for revoking access on disconnect. */
    private Account account;

    @Override
    public void load() {
        // Plugins load while the activity is created, which is when launchers must be registered.
        consent = getActivity().registerForActivityResult(
            new ActivityResultContracts.StartIntentSenderForResult(),
            this::onConsentResult
        );
    }

    private AuthorizationClient client() {
        return Identity.getAuthorizationClient(getActivity());
    }

    /**
     * Resolves with { accessToken }. With interactive false it never shows anything:
     * when the user has to choose or agree first, it rejects with code "needs-consent".
     */
    @PluginMethod
    public void authorize(PluginCall call) {
        boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", false));
        AuthorizationRequest request = AuthorizationRequest.builder().setRequestedScopes(SCOPES).build();
        client()
            .authorize(request)
            .addOnSuccessListener(result -> {
                if (!result.hasResolution()) {
                    resolveWith(call, result);
                    return;
                }
                if (!interactive) {
                    call.reject("Google needs the user to choose an account or agree", "needs-consent");
                    return;
                }
                PendingIntent intent = result.getPendingIntent();
                if (intent == null) {
                    call.reject("Google gave no screen to show", "failed");
                    return;
                }
                if (waiting != null) waiting.reject("Replaced by a newer request", "cancelled");
                waiting = call;
                consent.launch(new IntentSenderRequest.Builder(intent.getIntentSender()).build());
            })
            .addOnFailureListener(error -> rejectWith(call, error));
    }

    private void onConsentResult(ActivityResult activityResult) {
        PluginCall call = waiting;
        waiting = null;
        if (call == null) return;
        if (activityResult.getResultCode() != Activity.RESULT_OK || activityResult.getData() == null) {
            call.reject("The user closed the Google screen", "cancelled");
            return;
        }
        try {
            resolveWith(call, client().getAuthorizationResultFromIntent(activityResult.getData()));
        } catch (ApiException error) {
            rejectWith(call, error);
        }
    }

    private void resolveWith(PluginCall call, AuthorizationResult result) {
        String token = result.getAccessToken();
        if (token == null || !result.getGrantedScopes().contains(DRIVE_APPDATA)) {
            call.reject("Access to the app folder on Drive was not granted", "scope");
            return;
        }
        GoogleSignInAccount signedIn = result.toGoogleSignInAccount();
        if (signedIn != null && signedIn.getAccount() != null) account = signedIn.getAccount();
        JSObject out = new JSObject();
        out.put("accessToken", token);
        call.resolve(out);
    }

    private void rejectWith(PluginCall call, Exception error) {
        String code = "failed";
        if (error instanceof ApiException) {
            int status = ((ApiException) error).getStatusCode();
            if (status == CommonStatusCodes.CANCELED) code = "cancelled";
            else if (status == CommonStatusCodes.NETWORK_ERROR) code = "network";
            // The package and signing certificate are not registered for this app in Google Cloud.
            else if (status == CommonStatusCodes.DEVELOPER_ERROR) code = "not-registered";
        }
        call.reject(String.valueOf(error.getMessage()), code, error);
    }

    /** Forgets a token Google's servers no longer accept, so the next authorize gets a fresh one. */
    @PluginMethod
    public void clearToken(PluginCall call) {
        String token = call.getString("token");
        if (token == null || token.isEmpty()) {
            call.resolve();
            return;
        }
        client()
            .clearToken(ClearTokenRequest.builder().setToken(token).build())
            .addOnCompleteListener(task -> call.resolve());
    }

    /** Takes back the access given to this app, on disconnecting. */
    @PluginMethod
    public void revoke(PluginCall call) {
        if (account == null) {
            call.resolve();
            return;
        }
        RevokeAccessRequest request = RevokeAccessRequest.builder().setAccount(account).setScopes(SCOPES).build();
        client().revokeAccess(request).addOnCompleteListener(task -> {
            account = null;
            call.resolve();
        });
    }
}
