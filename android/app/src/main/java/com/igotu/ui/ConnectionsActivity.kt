package com.igotu.ui

import android.content.Intent
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.Toast
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.ViewModel
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.viewModelScope
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.igotu.connections.ConnectionPermissions
import com.igotu.connections.ConnectionsRepository
import com.igotu.connections.IgotuConnection
import com.igotu.databinding.ActivityConnectionsBinding
import com.igotu.databinding.ItemConnectionBinding
import dagger.hilt.android.AndroidEntryPoint
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

// ── ViewModel ─────────────────────────────────────────────────────────────────

@HiltViewModel
class ConnectionsViewModel @Inject constructor(
    private val repository: ConnectionsRepository
) : ViewModel() {

    private val _connections = MutableStateFlow<List<IgotuConnection>>(emptyList())
    val connections: StateFlow<List<IgotuConnection>> = _connections

    private val _inviteUrl = MutableStateFlow<String?>(null)
    val inviteUrl: StateFlow<String?> = _inviteUrl

    private val _loading = MutableStateFlow(false)
    val loading: StateFlow<Boolean> = _loading

    private val _error = MutableStateFlow<String?>(null)
    val error: StateFlow<String?> = _error

    fun loadConnections() {
        viewModelScope.launch {
            _loading.value = true
            repository.getConnections()
                .onSuccess { _connections.value = it }
                .onFailure { _error.value = it.message }
            _loading.value = false
        }
    }

    fun removeConnection(connectionId: String) {
        viewModelScope.launch {
            repository.removeConnection(connectionId)
                .onSuccess { loadConnections() }
                .onFailure { _error.value = it.message }
        }
    }

    fun updatePermissions(connectionId: String, permissions: ConnectionPermissions) {
        viewModelScope.launch { repository.updatePermissions(connectionId, permissions) }
    }

    fun blockUser(connectionId: String) {
        viewModelScope.launch { repository.blockUser(connectionId) }
    }

    fun createInvitation() {
        viewModelScope.launch {
            _loading.value = true
            repository.createInvitation()
                .onSuccess { _inviteUrl.value = it.shareUrl }
                .onFailure { _error.value = "Could not create invite: ${it.message}" }
            _loading.value = false
        }
    }
}

// ── Adapter ───────────────────────────────────────────────────────────────────

class ConnectionsAdapter(
    private val onRemove: (IgotuConnection) -> Unit
) : RecyclerView.Adapter<ConnectionsAdapter.VH>() {

    private var items = listOf<IgotuConnection>()
    fun submit(list: List<IgotuConnection>) { items = list; notifyDataSetChanged() }

    inner class VH(val binding: ItemConnectionBinding) : RecyclerView.ViewHolder(binding.root)

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) = VH(
        ItemConnectionBinding.inflate(LayoutInflater.from(parent.context), parent, false)
    )

    override fun getItemCount() = items.size

    override fun onBindViewHolder(holder: VH, position: Int) {
        val c = items[position]
        // Show first letter of connectedUserId as avatar until we have display names
        val displayName = c.connectedUserId.take(8)
        holder.binding.tvConnectionAvatar.text = displayName.firstOrNull()?.uppercase() ?: "?"
        holder.binding.tvConnectionId.text = displayName
        holder.binding.tvStatus.text = when (c.status.name) {
            "CONNECTED" -> "● Connected"
            "BLOCKED"   -> "● Blocked"
            else        -> c.status.name
        }
        holder.binding.btnRemove.setOnClickListener { onRemove(c) }
    }
}

// ── Activity ──────────────────────────────────────────────────────────────────

@AndroidEntryPoint
class ConnectionsActivity : AppCompatActivity() {

    private lateinit var binding: ActivityConnectionsBinding
    private val viewModel: ConnectionsViewModel by viewModels()
    private lateinit var adapter: ConnectionsAdapter

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityConnectionsBinding.inflate(layoutInflater)
        setContentView(binding.root)

        adapter = ConnectionsAdapter(onRemove = { viewModel.removeConnection(it.connectionId) })
        binding.rvConnections.layoutManager = LinearLayoutManager(this)
        binding.rvConnections.adapter = adapter

        binding.btnBack.setOnClickListener { finish() }
        binding.btnInvite.setOnClickListener { viewModel.createInvitation() }

        lifecycleScope.launch {
            viewModel.connections.collect { renderConnections(it) }
        }
        lifecycleScope.launch {
            viewModel.loading.collect { loading ->
                binding.btnInvite.isEnabled = !loading
                binding.btnInvite.text = if (loading) "…" else "+ Invite"
            }
        }
        lifecycleScope.launch {
            viewModel.error.collect { err ->
                err?.let {
                    Toast.makeText(this@ConnectionsActivity, it, Toast.LENGTH_LONG).show()
                }
            }
        }
        lifecycleScope.launch {
            viewModel.inviteUrl.collect { url ->
                url?.let { shareInviteUrl(it) }
            }
        }

        viewModel.loadConnections()
    }

    private fun renderConnections(connections: List<IgotuConnection>) {
        adapter.submit(connections)
        binding.tvEmpty.visibility = if (connections.isEmpty()) View.VISIBLE else View.GONE
    }

    private fun shareInviteUrl(url: String) {
        startActivity(
            Intent.createChooser(
                Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, "Join my safety circle on IGot-U: $url")
                    putExtra(Intent.EXTRA_SUBJECT, "IGot-U Safety Circle Invite")
                },
                "Share invite via"
            )
        )
    }
}
