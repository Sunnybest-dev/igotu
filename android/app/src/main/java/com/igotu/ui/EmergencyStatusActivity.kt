package com.igotu.ui

import android.os.Bundle
import android.view.WindowManager
import android.view.animation.AnimationUtils
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.ViewModel
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.viewModelScope
import com.igotu.R
import com.igotu.databinding.ActivityEmergencyStatusBinding
import com.igotu.sos.RecordingState
import com.igotu.sos.SosEngine
import com.igotu.sos.SosEvent
import com.igotu.sos.SosState
import dagger.hilt.android.AndroidEntryPoint
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

@AndroidEntryPoint
class EmergencyStatusActivity : AppCompatActivity() {

    private lateinit var binding: ActivityEmergencyStatusBinding
    private val viewModel: EmergencyStatusViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        binding = ActivityEmergencyStatusBinding.inflate(layoutInflater)
        setContentView(binding.root)

        binding.cardStatus.startAnimation(
            AnimationUtils.loadAnimation(this, R.anim.slide_in_bottom)
        )

        val eventId = intent.getStringExtra("event_id") ?: run { finish(); return }
        binding.btnCancel.setOnClickListener { viewModel.cancel(eventId) }

        lifecycleScope.launch {
            viewModel.sosState.collect { event ->
                if (event?.id == eventId) renderStatus(event)
                if (event?.state == SosState.RESOLVED || event?.state == SosState.CANCELLED) finish()
            }
        }
    }

    private fun renderStatus(event: SosEvent) {
        binding.tvEventId.text = "Event #${event.id.take(8)}"
        binding.tvShareUrl.text = event.shareUrl ?: "Generating…"

        val (recordingText, recordingColor) = when (event.recordingState) {
            RecordingState.ACTIVE    -> "RECORDING" to R.color.sos_red
            RecordingState.UPLOADING -> "UPLOADING" to R.color.cyan
            RecordingState.COMPLETE  -> "SAVED"     to R.color.safe_green
            RecordingState.FAILED    -> "FAILED"    to R.color.error
            RecordingState.STARTING  -> "STARTING"  to R.color.cyan
            else                     -> "IDLE"      to R.color.text_hint
        }
        binding.tvRecordingStatus.text = recordingText
        binding.tvRecordingStatus.setTextColor(getColor(recordingColor))

        val notified = event.contactsNotified.size
        binding.tvContactsStatus.text = if (notified > 0) "NOTIFIED ($notified)" else "PENDING"
        binding.tvContactsStatus.setTextColor(
            getColor(if (notified > 0) R.color.safe_green else R.color.text_hint)
        )

        binding.tvLocationStatus.setTextColor(getColor(R.color.safe_green))
    }
}

@HiltViewModel
class EmergencyStatusViewModel @Inject constructor(
    private val sosEngine: SosEngine
) : ViewModel() {
    val sosState: StateFlow<SosEvent?> = sosEngine.state

    fun cancel(eventId: String) {
        viewModelScope.launch { sosEngine.cancel(eventId) }
    }

    fun resolve(eventId: String) {
        viewModelScope.launch { sosEngine.resolve(eventId) }
    }
}
