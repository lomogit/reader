package io.github.lomogit.reader;

import android.app.Activity;
import android.provider.Settings;
import android.view.Window;
import android.view.WindowManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The brightness of the app's own window, for the reader's swipe up and down.
 * It needs no permission: the phone's own brightness setting is left as it is,
 * and other apps keep it.
 */
@CapacitorPlugin(name = "ScreenBrightness")
public class ScreenBrightnessPlugin extends Plugin {

    /** The dimmest the reader goes: at 0 some screens turn off altogether. */
    private static final float MIN = 0.01f;

    /** The brightness the window has now, 0 to 1; the phone's own when the app sets none. */
    @PluginMethod
    public void get(PluginCall call) {
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            float value = activity.getWindow().getAttributes().screenBrightness;
            JSObject result = new JSObject();
            result.put("value", value >= 0 ? value : systemBrightness());
            call.resolve(result);
        });
    }

    /** Sets the window's brightness, 0 to 1; a negative value gives the phone's own back. */
    @PluginMethod
    public void set(PluginCall call) {
        Double value = call.getDouble("value");
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            WindowManager.LayoutParams params = window.getAttributes();
            params.screenBrightness = value == null || value < 0
                ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                : (float) Math.max(MIN, Math.min(1, value));
            window.setAttributes(params);
            call.resolve();
        });
    }

    private float systemBrightness() {
        try {
            int raw = Settings.System.getInt(getContext().getContentResolver(), Settings.System.SCREEN_BRIGHTNESS);
            return Math.max(MIN, Math.min(1, raw / 255f));
        } catch (Settings.SettingNotFoundException e) {
            return 0.5f;
        }
    }
}
