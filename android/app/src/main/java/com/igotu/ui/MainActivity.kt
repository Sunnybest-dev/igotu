package com.igotu.ui

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.content.Intent
import android.os.Bundle
import android.view.MotionEvent
import android.view.View
import android.view.animation.AnimationUtils
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.igotu.R
import com.igotu.databinding.ActivityMainBinding
import com.igotu.sos.SosState
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.launch

@AndroidEntryPoint
class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private val viewModel: MainViewModel by viewModels()

    private var sosHoldStart = 0L
    private val SOS_HOLD_MS = 2000L
    private var pulseRunning = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        runEntranceAnimations()
        setupSosButton()
        setupQuickActions()
        observeState()
    }

    // ── Entrance animations ────────────────────────────────────────────────

    private fun runEntranceAnimations() {
        // Status banner slides in first
        binding.layoutSafetyBanner.alpha = 0f
        binding.layoutSafetyBanner.translationY = 40f
        binding.layoutSafetyBanner.animate()
            .alpha(1f).translationY(0f)
            .setDuration(450).setStartDelay(100)
            .setInterpolator(DecelerateInterpolator())
            .start()

        // SOS button explodes in with overshoot
        binding.btnSos.scaleX = 0f
        binding.btnSos.scaleY = 0f
        binding.btnSos.alpha = 0f
        binding.btnSos.animate()
            .scaleX(1f).scaleY(1f).alpha(1f)
            .setDuration(600).setStartDelay(300)
            .setInterpolator(OvershootInterpolator(1.2f))
            .start()

        // Action cards stagger in from bottom
        val cards = listOf(
            binding.btnEmergencyContacts,
            binding.btnVoiceSettings,
            binding.btnConnections,
            binding.btnPrivacy,
            binding.btnShareLocation,
            binding.btnCheckIn
        )
        cards.forEachIndexed { i, card ->
            card.alpha = 0f
            card.translationY = 60f
            card.animate()
                .alpha(1f).translationY(0f)
                .setDuration(400)
                .setStartDelay(600L + (i * 60L))
                .setInterpolator(DecelerateInterpolator())
                .start()
        }
    }

    // ── 3-ring SOS pulse ──────────────────────────────────────────────────

    private fun startSosPulse() {
        if (pulseRunning) return
        pulseRunning = true
        pulseSingleRing(binding.ivSosPulse, 0L)
        pulseSingleRing(binding.ivSosPulse2, 200L)
        pulseSingleRing(binding.ivSosPulse3, 400L)
    }

    private fun pulseSingleRing(ring: View, delay: Long) {
        ring.scaleX = 1f
        ring.scaleY = 1f
        ring.alpha = 0.8f

        val scaleX = ObjectAnimator.ofFloat(ring, "scaleX", 1f, 1.6f)
        val scaleY = ObjectAnimator.ofFloat(ring, "scaleY", 1f, 1.6f)
        val alpha  = ObjectAnimator.ofFloat(ring, "alpha", 0.8f, 0f)

        AnimatorSet().apply {
            playTogether(scaleX, scaleY, alpha)
            duration = 900
            startDelay = delay
            interpolator = DecelerateInterpolator()
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    if (pulseRunning) pulseSingleRing(ring, 0L)
                }
            })
            start()
        }
    }

    private fun stopSosPulse() {
        pulseRunning = false
        listOf(binding.ivSosPulse, binding.ivSosPulse2, binding.ivSosPulse3).forEach {
            it.animate().alpha(0f).scaleX(1f).scaleY(1f).setDuration(300).start()
        }
    }

    // ── SOS button hold ───────────────────────────────────────────────────

    private fun setupSosButton() {
        binding.btnSos.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    sosHoldStart = System.currentTimeMillis()
                    startSosPulse()
                    // Button press scale down
                    binding.btnSos.animate().scaleX(0.92f).scaleY(0.92f).setDuration(100).start()
                    true
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    binding.btnSos.animate().scaleX(1f).scaleY(1f)
                        .setDuration(200)
                        .setInterpolator(OvershootInterpolator())
                        .start()
                    if (event.action == MotionEvent.ACTION_UP &&
                        System.currentTimeMillis() - sosHoldStart >= SOS_HOLD_MS) {
                        viewModel.activateSos()
                    } else {
                        stopSosPulse()
                    }
                    true
                }
                else -> false
            }
        }
    }

    // ── Quick actions ─────────────────────────────────────────────────────

    private fun setupQuickActions() {
        binding.btnEmergencyContacts.setOnClickListener {
            startActivity(Intent(this, EmergencyContactsActivity::class.java))
        }
        binding.btnVoiceSettings.setOnClickListener {
            startActivity(Intent(this, VoiceSettingsActivity::class.java))
        }
        binding.btnConnections.setOnClickListener {
            startActivity(Intent(this, ConnectionsActivity::class.java))
        }
        binding.btnPrivacy.setOnClickListener {
            startActivity(Intent(this, PrivacyLockdownActivity::class.java))
        }
        binding.btnShareLocation.setOnClickListener {
            // Share current location via Android share sheet
            val locationText = "I'm sharing my live location with you via IGot-U. Stay safe!"
            startActivity(
                Intent.createChooser(
                    Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_TEXT, locationText)
                    },
                    "Share location via"
                )
            )
        }
        binding.btnCheckIn.setOnClickListener {
            // Send a check-in message to safety circle
            val checkInText = "✅ I'm safe and checking in via IGot-U."
            startActivity(
                Intent.createChooser(
                    Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_TEXT, checkInText)
                    },
                    "Send check-in via"
                )
            )
        }
    }

    // ── State observers ───────────────────────────────────────────────────

    private fun observeState() {
        lifecycleScope.launch {
            viewModel.sosState.collect { event ->
                when (event?.state) {
                    SosState.ACTIVE -> startActivity(
                        Intent(this@MainActivity, EmergencyStatusActivity::class.java)
                            .putExtra("event_id", event.id)
                    )
                    else -> {}
                }
            }
        }
        lifecycleScope.launch {
            viewModel.voiceActive.collect { active ->
                binding.tvVoiceStatus.text = if (active) "● VOICE ON" else "● VOICE OFF"
                binding.tvVoiceStatus.setTextColor(
                    getColor(if (active) R.color.safe_green else R.color.text_hint)
                )
            }
        }
    }
}
