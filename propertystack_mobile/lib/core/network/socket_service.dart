import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;
import 'api_client.dart';

/// Socket events that affect leases, renewals, stats, and tenant occupancy views.
const Set<String> leaseLifecycleSocketEvents = {
  'LEASE_UPDATED',
  'LEASE_RENEWED',
  'LEASE_RENEWAL_OFFER',
  'LEASE_RENEWAL_REJECTED',
  'LEASE_RENEWAL_APPROVAL_NEEDED',
  'LEASE_RENEWAL_LANDLORD_APPROVED',
  'LEASE_RENEWAL_LANDLORD_REJECTED',
  'WORKSPACE_UPDATED',
};

class SocketService {
  static final SocketService _instance = SocketService._internal();
  factory SocketService() => _instance;

  io.Socket? _socket;
  final _eventController = StreamController<Map<String, dynamic>>.broadcast();

  String? _currentWorkspaceId;
  final Set<String> _currentMaintenanceRooms = {};

  Stream<Map<String, dynamic>> get eventStream => _eventController.stream;

  SocketService._internal();

  Future<void> init() async {
    final token = await ApiClient().storage.read(key: 'access_token');
    if (token == null) return;

    // Dispose old socket if it exists to refresh with new token
    if (_socket != null) {
      debugPrint('[Socket] Re-initializing socket with new token...');
      _socket?.dispose();
    }

    // Remove the '/api' suffix from baseUrl to get the root server URL for Socket.io
    final rootUrl = ApiConfig.baseUrl.replaceAll('/api', '');

    _socket = io.io(rootUrl, io.OptionBuilder()
      .setTransports(['websocket', 'polling']) // Allow polling fallback
      .setAuth({'token': token})
      .enableAutoConnect()
      .setReconnectionAttempts(10)
      .setReconnectionDelay(2000)
      .build());

    _socket?.onConnect((_) {
      debugPrint('[Socket] Connected to server: ${_socket?.id}');
      _eventController.add({'type': 'socket-connected'});
      // Auto-rejoin rooms if we were disconnected
      if (_currentWorkspaceId != null) {
        debugPrint('[Socket] Re-joining workspace: $_currentWorkspaceId');
        _socket?.emit('join-workspace', _currentWorkspaceId);
      }
      for (final reqId in _currentMaintenanceRooms) {
        if (_currentWorkspaceId != null) {
          _socket?.emit('join-maintenance', {'workspaceId': _currentWorkspaceId, 'requestId': reqId});
        }
      }
    });

    _socket?.onConnectError((data) {
      debugPrint('[Socket] Connection Error: $data');
    });

    _socket?.onDisconnect((data) {
      debugPrint('[Socket] Disconnected: $data');
    });

    _socket?.onError((data) {
      debugPrint('[Socket] Error: $data');
    });

    _socket?.on('PAYMENT_UPDATED', (data) {
      debugPrint('[Socket] Event: PAYMENT_UPDATED');
      _eventController.add({'type': 'PAYMENT_UPDATED', 'data': data});
    });

    _socket?.on('MAINTENANCE_UPDATED', (data) {
      debugPrint('[Socket] Event: MAINTENANCE_UPDATED');
      _eventController.add({'type': 'MAINTENANCE_UPDATED', 'data': data});
    });

    _socket?.on('LEASE_UPDATED', (data) {
      debugPrint('[Socket] Event: LEASE_UPDATED');
      _eventController.add({'type': 'LEASE_UPDATED', 'data': data});
    });
    
    _socket?.on('LEASE_RENEWAL_OFFER', (data) {
      debugPrint('[Socket] Event: LEASE_RENEWAL_OFFER');
      _eventController.add({'type': 'LEASE_RENEWAL_OFFER', 'data': data});
    });

    _socket?.on('LEASE_RENEWED', (data) {
      debugPrint('[Socket] Event: LEASE_RENEWED');
      _eventController.add({'type': 'LEASE_RENEWED', 'data': data});
    });

    _socket?.on('LEASE_RENEWAL_REJECTED', (data) {
      debugPrint('[Socket] Event: LEASE_RENEWAL_REJECTED');
      _eventController.add({'type': 'LEASE_RENEWAL_REJECTED', 'data': data});
    });

    _socket?.on('LEASE_RENEWAL_APPROVAL_NEEDED', (data) {
      debugPrint('[Socket] Event: LEASE_RENEWAL_APPROVAL_NEEDED');
      _eventController.add({'type': 'LEASE_RENEWAL_APPROVAL_NEEDED', 'data': data});
    });

    _socket?.on('LEASE_RENEWAL_LANDLORD_APPROVED', (data) {
      debugPrint('[Socket] Event: LEASE_RENEWAL_LANDLORD_APPROVED');
      _eventController.add({'type': 'LEASE_RENEWAL_LANDLORD_APPROVED', 'data': data});
    });

    _socket?.on('LEASE_RENEWAL_LANDLORD_REJECTED', (data) {
      debugPrint('[Socket] Event: LEASE_RENEWAL_LANDLORD_REJECTED');
      _eventController.add({'type': 'LEASE_RENEWAL_LANDLORD_REJECTED', 'data': data});
    });

    _socket?.on('NOTIFICATION_CREATED', (data) {
      debugPrint('[Socket] Event: NOTIFICATION_CREATED');
      _eventController.add({'type': 'NOTIFICATION_CREATED', 'data': data});
    });

    _socket?.on('WORKSPACE_UPDATED', (data) {
      debugPrint('[Socket] Event: WORKSPACE_UPDATED');
      _eventController.add({'type': 'WORKSPACE_UPDATED', 'data': data});
    });

    _socket?.on('UPGRADE_REQUEST_UPDATED', (data) {
      debugPrint('[Socket] Event: UPGRADE_REQUEST_UPDATED');
      _eventController.add({'type': 'UPGRADE_REQUEST_UPDATED', 'data': data});
    });

    _socket?.on('maintenance-message', (data) {
      debugPrint('[Socket] Event: maintenance-message');
      _eventController.add({'type': 'maintenance-message', 'data': data});
    });

    _socket?.connect();
  }

  void joinWorkspace(String workspaceId) {
    _currentWorkspaceId = workspaceId;
    if (_socket?.connected ?? false) {
      _socket?.emit('join-workspace', workspaceId);
      debugPrint('[Socket] Joined workspace room: $workspaceId');
    }
  }

  void joinMaintenanceRoom(String workspaceId, String requestId) {
    _currentWorkspaceId = workspaceId;
    _currentMaintenanceRooms.add(requestId);
    if (_socket?.connected ?? false) {
      _socket?.emit('join-maintenance', {'workspaceId': workspaceId, 'requestId': requestId});
      debugPrint('[Socket] Joined maintenance room: $requestId');
    }
  }

  void leaveMaintenanceRoom(String requestId) {
    _currentMaintenanceRooms.remove(requestId);
    _socket?.emit('leave-maintenance', requestId);
    debugPrint('[Socket] Left maintenance room: $requestId');
  }

  /// Security: Disconnects socket and clears room state on logout so the next
  /// authenticated user on this device never inherits prior workspace subscriptions.
  void disconnect() {
    _currentWorkspaceId = null;
    _currentMaintenanceRooms.clear();
    _socket?.disconnect();
    _socket?.dispose();
    _socket = null;
    debugPrint('[Socket] Disconnected and cleared room state');
  }

  void dispose() {
    disconnect();
    _eventController.close();
  }
}
