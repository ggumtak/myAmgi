package com.ggumtak.myamgi.ui

import android.view.InputDevice
import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Test

class StudyKeyRoutingTest {

    @Test
    fun physicalKeyboardDpadAndArrowKeysPassThroughToWebView() {
        val dpadKeys = listOf(
            KeyEvent.KEYCODE_DPAD_LEFT,
            KeyEvent.KEYCODE_DPAD_RIGHT,
            KeyEvent.KEYCODE_DPAD_UP,
            KeyEvent.KEYCODE_DPAD_DOWN,
            KeyEvent.KEYCODE_DPAD_CENTER
        )
        for (keyCode in dpadKeys) {
            for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP)) {
                val decision = StudyKeyRouting.decide(
                    keyCode = keyCode,
                    action = action,
                    onStudy = true,
                    keyboardType = InputDevice.KEYBOARD_TYPE_ALPHABETIC,
                    isInputFocused = false,
                    isAltPressed = false,
                    isVolumeKeyStudyActive = true
                )
                assertEquals(
                    "Physical keyboard keyCode=$keyCode action=$action must pass through",
                    StudyKeyRouting.Decision.PassThrough,
                    decision
                )
            }
        }
    }

    @Test
    fun remoteAndEinkDpadKeysRouteThroughNativeShellPath() {
        val expected = mapOf(
            KeyEvent.KEYCODE_DPAD_LEFT to "ArrowLeft",
            KeyEvent.KEYCODE_DPAD_RIGHT to "ArrowRight",
            KeyEvent.KEYCODE_DPAD_UP to "ArrowUp",
            KeyEvent.KEYCODE_DPAD_DOWN to "ArrowDown",
            KeyEvent.KEYCODE_DPAD_CENTER to "Enter"
        )
        for (kbType in listOf(InputDevice.KEYBOARD_TYPE_NON_ALPHABETIC, InputDevice.KEYBOARD_TYPE_NONE)) {
            for ((keyCode, expectedName) in expected) {
                assertEquals(
                    StudyKeyRouting.Decision.PublishAndConsume(expectedName),
                    StudyKeyRouting.decide(
                        keyCode = keyCode,
                        action = KeyEvent.ACTION_DOWN,
                        onStudy = true,
                        keyboardType = kbType,
                        isInputFocused = false,
                        isAltPressed = false,
                        isVolumeKeyStudyActive = false
                    )
                )
                assertEquals(
                    StudyKeyRouting.Decision.ConsumeOnly,
                    StudyKeyRouting.decide(
                        keyCode = keyCode,
                        action = KeyEvent.ACTION_UP,
                        onStudy = true,
                        keyboardType = kbType,
                        isInputFocused = false,
                        isAltPressed = false,
                        isVolumeKeyStudyActive = false
                    )
                )
            }
        }
    }

    @Test
    fun keysOutsideStudyAlwaysPassThrough() {
        assertEquals(
            StudyKeyRouting.Decision.PassThrough,
            StudyKeyRouting.decide(
                keyCode = KeyEvent.KEYCODE_DPAD_RIGHT,
                action = KeyEvent.ACTION_DOWN,
                onStudy = false,
                keyboardType = InputDevice.KEYBOARD_TYPE_NON_ALPHABETIC,
                isInputFocused = false,
                isAltPressed = false,
                isVolumeKeyStudyActive = true
            )
        )
        assertEquals(
            StudyKeyRouting.Decision.PassThrough,
            StudyKeyRouting.decide(
                keyCode = KeyEvent.KEYCODE_VOLUME_DOWN,
                action = KeyEvent.ACTION_DOWN,
                onStudy = false,
                keyboardType = InputDevice.KEYBOARD_TYPE_NONE,
                isInputFocused = false,
                isAltPressed = false,
                isVolumeKeyStudyActive = true
            )
        )
    }

    @Test
    fun volumeKeysRespectStudySettingAndConsumeUp() {
        assertEquals(
            StudyKeyRouting.Decision.PassThrough,
            StudyKeyRouting.decide(
                keyCode = KeyEvent.KEYCODE_VOLUME_UP,
                action = KeyEvent.ACTION_DOWN,
                onStudy = true,
                keyboardType = InputDevice.KEYBOARD_TYPE_NONE,
                isInputFocused = false,
                isAltPressed = false,
                isVolumeKeyStudyActive = false
            )
        )
        assertEquals(
            StudyKeyRouting.Decision.PublishAndConsume("VolumeUp"),
            StudyKeyRouting.decide(
                keyCode = KeyEvent.KEYCODE_VOLUME_UP,
                action = KeyEvent.ACTION_DOWN,
                onStudy = true,
                keyboardType = InputDevice.KEYBOARD_TYPE_NONE,
                isInputFocused = false,
                isAltPressed = false,
                isVolumeKeyStudyActive = true
            )
        )
        assertEquals(
            StudyKeyRouting.Decision.ConsumeOnly,
            StudyKeyRouting.decide(
                keyCode = KeyEvent.KEYCODE_VOLUME_UP,
                action = KeyEvent.ACTION_UP,
                onStudy = true,
                keyboardType = InputDevice.KEYBOARD_TYPE_NONE,
                isInputFocused = false,
                isAltPressed = false,
                isVolumeKeyStudyActive = true
            )
        )
    }

    @Test
    fun hanjaShortcutsRespectInputFocusAndAltModifier() {
        assertEquals(
            StudyKeyRouting.Decision.PublishAndConsume("KeyQ"),
            StudyKeyRouting.decide(
                keyCode = KeyEvent.KEYCODE_Q,
                action = KeyEvent.ACTION_DOWN,
                onStudy = true,
                keyboardType = InputDevice.KEYBOARD_TYPE_ALPHABETIC,
                isInputFocused = false,
                isAltPressed = false,
                isVolumeKeyStudyActive = false
            )
        )
        assertEquals(
            StudyKeyRouting.Decision.PassThrough,
            StudyKeyRouting.decide(
                keyCode = KeyEvent.KEYCODE_Q,
                action = KeyEvent.ACTION_DOWN,
                onStudy = true,
                keyboardType = InputDevice.KEYBOARD_TYPE_ALPHABETIC,
                isInputFocused = true,
                isAltPressed = false,
                isVolumeKeyStudyActive = false
            )
        )
        assertEquals(
            StudyKeyRouting.Decision.PassThrough,
            StudyKeyRouting.decide(
                keyCode = KeyEvent.KEYCODE_W,
                action = KeyEvent.ACTION_DOWN,
                onStudy = true,
                keyboardType = InputDevice.KEYBOARD_TYPE_ALPHABETIC,
                isInputFocused = false,
                isAltPressed = true,
                isVolumeKeyStudyActive = false
            )
        )
    }

    @Test
    fun pageAndMediaKeysAlwaysRouteInStudyWhenNotTyping() {
        assertEquals(
            StudyKeyRouting.Decision.PublishAndConsume("PageDown"),
            StudyKeyRouting.decide(
                keyCode = KeyEvent.KEYCODE_PAGE_DOWN,
                action = KeyEvent.ACTION_DOWN,
                onStudy = true,
                keyboardType = InputDevice.KEYBOARD_TYPE_ALPHABETIC,
                isInputFocused = false,
                isAltPressed = false,
                isVolumeKeyStudyActive = false
            )
        )
        assertEquals(
            StudyKeyRouting.Decision.ConsumeOnly,
            StudyKeyRouting.decide(
                keyCode = KeyEvent.KEYCODE_MEDIA_NEXT,
                action = KeyEvent.ACTION_UP,
                onStudy = true,
                keyboardType = InputDevice.KEYBOARD_TYPE_NONE,
                isInputFocused = false,
                isAltPressed = false,
                isVolumeKeyStudyActive = false
            )
        )
    }
}
