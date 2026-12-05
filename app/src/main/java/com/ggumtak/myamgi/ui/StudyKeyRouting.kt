package com.ggumtak.myamgi.ui

import android.view.InputDevice
import android.view.KeyEvent

/**
 * Pure routing decision for Android hardware / keyboard key events in [MainActivity.dispatchKeyEvent].
 *
 * Physical keyboards (`InputDevice.KEYBOARD_TYPE_ALPHABETIC`) let all D-pad / arrow / center keys
 * pass through to WebView so they arrive with the same DOM `Arrow*` / `Enter` binding names that
 * the Settings key-capture sheet records (and work normally inside dialogs and inputs).
 * Non-alphabetic controllers (Bluetooth remotes, e-ink hardware D-pads) continue through the native
 * SSE shell path as `Dpad*` / `Enter`.
 */
internal object StudyKeyRouting {

    sealed interface Decision {
        data object PassThrough : Decision
        data class PublishAndConsume(val keyName: String) : Decision
        data object ConsumeOnly : Decision
    }

    fun canonicalKeyName(keyCode: Int): String? = when (keyCode) {
        KeyEvent.KEYCODE_VOLUME_UP -> "VolumeUp"
        KeyEvent.KEYCODE_VOLUME_DOWN -> "VolumeDown"
        KeyEvent.KEYCODE_PAGE_UP -> "PageUp"
        KeyEvent.KEYCODE_PAGE_DOWN -> "PageDown"
        KeyEvent.KEYCODE_DPAD_UP -> "ArrowUp"
        KeyEvent.KEYCODE_DPAD_DOWN -> "ArrowDown"
        KeyEvent.KEYCODE_DPAD_LEFT -> "ArrowLeft"
        KeyEvent.KEYCODE_DPAD_RIGHT -> "ArrowRight"
        KeyEvent.KEYCODE_DPAD_CENTER -> "Enter"
        KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "MediaPlayPause"
        KeyEvent.KEYCODE_MEDIA_NEXT -> "MediaTrackNext"
        KeyEvent.KEYCODE_MEDIA_PREVIOUS -> "MediaTrackPrevious"
        KeyEvent.KEYCODE_MEDIA_STOP -> "MediaStop"
        KeyEvent.KEYCODE_Q -> "KeyQ"
        KeyEvent.KEYCODE_W -> "KeyW"
        else -> null
    }

    fun isVolumeKey(keyCode: Int): Boolean =
        keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN

    fun isPageOrMediaKey(keyCode: Int): Boolean =
        isVolumeKey(keyCode) ||
            keyCode == KeyEvent.KEYCODE_PAGE_UP ||
            keyCode == KeyEvent.KEYCODE_PAGE_DOWN ||
            keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE ||
            keyCode == KeyEvent.KEYCODE_MEDIA_NEXT ||
            keyCode == KeyEvent.KEYCODE_MEDIA_PREVIOUS ||
            keyCode == KeyEvent.KEYCODE_MEDIA_STOP

    fun isDpadKey(keyCode: Int): Boolean =
        keyCode == KeyEvent.KEYCODE_DPAD_UP ||
            keyCode == KeyEvent.KEYCODE_DPAD_DOWN ||
            keyCode == KeyEvent.KEYCODE_DPAD_LEFT ||
            keyCode == KeyEvent.KEYCODE_DPAD_RIGHT ||
            keyCode == KeyEvent.KEYCODE_DPAD_CENTER

    fun isHanjaShortcut(keyCode: Int): Boolean =
        keyCode == KeyEvent.KEYCODE_Q || keyCode == KeyEvent.KEYCODE_W

    fun decide(
        keyCode: Int,
        action: Int,
        onStudy: Boolean,
        keyboardType: Int,
        isInputFocused: Boolean,
        isAltPressed: Boolean,
        isVolumeKeyStudyActive: Boolean
    ): Decision {
        val keyName = canonicalKeyName(keyCode) ?: return Decision.PassThrough
        if (!onStudy) return Decision.PassThrough

        // Physical keyboard arrows & center key pass through to WebView so they use the same
        // binding tokens (ArrowLeft/ArrowRight/ArrowUp/ArrowDown/Enter) as KeyCaptureSheet
        // and behave normally inside modals/dialogs. Remotes still use the native D-pad path.
        if (isDpadKey(keyCode) && keyboardType == InputDevice.KEYBOARD_TYPE_ALPHABETIC) {
            return Decision.PassThrough
        }

        if (isInputFocused || isAltPressed) return Decision.PassThrough

        if (isVolumeKey(keyCode)) {
            if (!isVolumeKeyStudyActive) return Decision.PassThrough
            // Consume BOTH ACTION_DOWN and ACTION_UP so Android's volume HUD never pops up.
            return if (action == KeyEvent.ACTION_DOWN) {
                Decision.PublishAndConsume(keyName)
            } else {
                Decision.ConsumeOnly
            }
        }

        if (isPageOrMediaKey(keyCode)) {
            return if (action == KeyEvent.ACTION_DOWN) {
                Decision.PublishAndConsume(keyName)
            } else {
                Decision.ConsumeOnly
            }
        }

        if (isDpadKey(keyCode) || isHanjaShortcut(keyCode)) {
            return when (action) {
                KeyEvent.ACTION_DOWN -> Decision.PublishAndConsume(keyName)
                KeyEvent.ACTION_UP -> Decision.ConsumeOnly
                else -> Decision.PassThrough
            }
        }

        return Decision.PassThrough
    }
}
