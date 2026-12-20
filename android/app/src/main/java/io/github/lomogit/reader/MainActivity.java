package io.github.lomogit.reader;

import android.os.Bundle;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugins are registered before the bridge starts.
        registerPlugin(GoogleDriveAuthPlugin.class);
        registerPlugin(ScreenBrightnessPlugin.class);
        super.onCreate(savedInstanceState);

        // Back first asks the page (src/backButton.ts) to close a note, a panel or the book;
        // only when it has nothing left to close does Android leave the app.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() == null ? null : getBridge().getWebView();
                if (webView == null) {
                    leave(this);
                    return;
                }
                webView.evaluateJavascript(
                    "typeof window.readerBack === 'function' && window.readerBack() === true",
                    (handled) -> {
                        if (!"true".equals(handled)) leave(this);
                    }
                );
            }
        });
    }

    private void leave(OnBackPressedCallback callback) {
        callback.setEnabled(false);
        getOnBackPressedDispatcher().onBackPressed();
        callback.setEnabled(true);
    }
}
