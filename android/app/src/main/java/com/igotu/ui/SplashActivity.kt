package com.igotu.ui

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.animation.AnimationUtils
import android.view.animation.DecelerateInterpolator
import androidx.appcompat.app.AppCompatActivity
import com.igotu.R
import com.igotu.data.TokenStore
import com.igotu.databinding.ActivitySplashBinding
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject

@SuppressLint("CustomSplashScreen")
@AndroidEntryPoint
class SplashActivity : AppCompatActivity() {

    private lateinit var binding: ActivitySplashBinding
    @Inject lateinit var tokenStore: TokenStore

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
        binding.ivSplashShield.visibility = View.VISIBLE
        binding.ivSplashShield.startAnimation(
            AnimationUtils.loadAnimation(this, R.anim.splash_shield_in)
        )

        binding.tvSplashName.visibility = View.VISIBLE
        binding.tvSplashName.startAnimation(
            AnimationUtils.loadAnimation(this, R.anim.splash_text_in)
        )

        binding.tvSplashTagline.visibility = View.VISIBLE
        binding.tvSplashTagline.startAnimation(
            AnimationUtils.loadAnimation(this, R.anim.splash_tagline_in)
        )

        // Loading bar sweep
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

        // Navigate after animations — skip landing if already logged in
        binding.root.postDelayed({
            val destination = if (tokenStore.isLoggedIn()) {
                Intent(this, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            } else {
                Intent(this, LandingActivity::class.java)
            }
            startActivity(destination)
            overridePendingTransition(android.R.anim.fade_in, android.R.anim.fade_out)
            finish()
        }, 2800)
    }
}
