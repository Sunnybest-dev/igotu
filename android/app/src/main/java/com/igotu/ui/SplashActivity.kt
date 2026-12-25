package com.igotu.ui

import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.animation.AnimationUtils
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import androidx.appcompat.app.AppCompatActivity
import com.igotu.R
import com.igotu.databinding.ActivitySplashBinding

@SuppressLint("CustomSplashScreen")
class SplashActivity : AppCompatActivity() {

    private lateinit var binding: ActivitySplashBinding

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_FULLSCREEN or
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        )
        binding = ActivitySplashBinding.inflate(layoutInflater)
        setContentView(binding.root)
        runAnimations()
    }

    private fun runAnimations() {
        // 1 — Shield: explosive scale from 0 with overshoot bounce
        binding.ivSplashShield.visibility = View.VISIBLE
        binding.ivSplashShield.startAnimation(
            AnimationUtils.loadAnimation(this, R.anim.splash_shield_in)
        )

        // 2 — Glow bloom pulses in behind shield
        ObjectAnimator.ofFloat(binding.root.getChildAt(0), "alpha", 0f, 0.6f).apply {
            duration = 800
            startDelay = 200
            interpolator = DecelerateInterpolator()
            start()
        }

        // 3 — App name slides up
        binding.tvSplashName.visibility = View.VISIBLE
        binding.tvSplashName.startAnimation(
            AnimationUtils.loadAnimation(this, R.anim.splash_text_in)
        )

        // 4 — Tagline fades in
        binding.tvSplashTagline.visibility = View.VISIBLE
        binding.tvSplashTagline.startAnimation(
            AnimationUtils.loadAnimation(this, R.anim.splash_tagline_in)
        )

        // 5 — Loading bar sweeps across
        binding.viewLoadingBar.post {
            val trackWidth = binding.viewLoadingTrack.width.toFloat()
            ValueAnimator.ofFloat(0f, trackWidth).apply {
                duration = 900
                startDelay = 1300
                interpolator = DecelerateInterpolator()
                addUpdateListener { anim ->
                    val params = binding.viewLoadingBar.layoutParams
                    params.width = (anim.animatedValue as Float).toInt()
                    binding.viewLoadingBar.layoutParams = params
                }
                start()
            }
        }

        // 6 — Navigate after everything settles
        binding.root.postDelayed({
            startActivity(Intent(this, LandingActivity::class.java))
            overridePendingTransition(android.R.anim.fade_in, android.R.anim.fade_out)
            finish()
        }, 2800)
    }
}
