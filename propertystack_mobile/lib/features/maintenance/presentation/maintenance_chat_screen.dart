import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';
import 'maintenance_chat_notifier.dart';
import '../../../../shared/domain/maintenance_message.dart';
import 'package:intl/intl.dart';
import '../../../core/widgets/app_loading_indicator.dart';

import '../../auth/presentation/auth_notifier.dart';
import 'maintenance_notifier.dart';

class MaintenanceChatScreen extends ConsumerStatefulWidget {
  final String requestId;
  final String description;

  const MaintenanceChatScreen({
    super.key,
    required this.requestId,
    required this.description,
  });

  @override
  ConsumerState<MaintenanceChatScreen> createState() => _MaintenanceChatScreenState();
}

class _MaintenanceChatScreenState extends ConsumerState<MaintenanceChatScreen> {
  final TextEditingController _messageController = TextEditingController();
  final ScrollController _scrollController = ScrollController();

  void _scrollToBottom() {
    if (_scrollController.hasClients) {
      _scrollController.animateTo(
        _scrollController.position.maxScrollExtent,
        duration: const Duration(milliseconds: 300),
        curve: Curves.easeOut,
      );
    }
  }

  @override
  void dispose() {
    _messageController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final messagesState = ref.watch(maintenanceChatProvider(widget.requestId));
    final authState = ref.watch(authStateProvider);
    final user = authState.valueOrNull;
    final isPropertyManager = user?.role == 'PROPERTY_MANAGER' ||
        (user?.workspaces.any(
              (m) => m.role == 'PROPERTY_MANAGER',
            ) ??
            false);

    return Scaffold(
      backgroundColor: AppTheme.scaffoldColor(context),
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Issue History',
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.bold,
                color: AppTheme.inkPrimary(context),
              ),
            ),
            Text(
              widget.description,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 12,
                color: AppTheme.inkSecondary(context),
              ),
            ),
          ],
        ),
        elevation: 0,
        backgroundColor: AppTheme.surfaceColor(context),
        foregroundColor: AppTheme.inkPrimary(context),
        actions: [
          if (isPropertyManager)
            PopupMenuButton<String>(
              icon: Icon(Icons.edit_note, color: AppTheme.cobalt(context)),
              tooltip: 'Update Status',
              onSelected: (String status) async {
                try {
                  await ref.read(maintenanceProvider.notifier).updateStatus(
                    requestId: widget.requestId,
                    status: status,
                  );
                  if (context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text('Ticket status updated to $status')),
                    );
                  }
                } catch (e) {
                  if (context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text('Failed to update status: $e')),
                    );
                  }
                }
              },
              itemBuilder: (BuildContext context) => <PopupMenuEntry<String>>[
                const PopupMenuItem<String>(
                  value: 'IN_PROGRESS',
                  child: Row(
                    children: [
                      Icon(Icons.hourglass_top, color: Colors.orange, size: 20),
                      SizedBox(width: 8),
                      Flexible(child: Text('Mark In Progress', overflow: TextOverflow.ellipsis)),
                    ],
                  ),
                ),
                const PopupMenuItem<String>(
                  value: 'COMPLETED',
                  child: Row(
                    children: [
                      Icon(Icons.check_circle_outline, color: Colors.green, size: 20),
                      SizedBox(width: 8),
                      Flexible(child: Text('Mark Resolved', overflow: TextOverflow.ellipsis)),
                    ],
                  ),
                ),
                const PopupMenuItem<String>(
                  value: 'PENDING',
                  child: Row(
                    children: [
                      Icon(Icons.replay, color: Colors.grey, size: 20),
                      SizedBox(width: 8),
                      Flexible(child: Text('Reopen as Pending', overflow: TextOverflow.ellipsis)),
                    ],
                  ),
                ),
              ],
            ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            child: messagesState.when(
              data: (messages) {
                if (messages.isEmpty) {
                  return const Center(child: Text('No activity yet.'));
                }

                // Schedule scroll to bottom after build
                WidgetsBinding.instance.addPostFrameCallback((_) => _scrollToBottom());

                return ListView.builder(
                  controller: _scrollController,
                  padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
                  itemCount: messages.length,
                  itemBuilder: (context, index) {
                    final message = messages[index];
                    final isLast = index == messages.length - 1;

                    return _TimelineMessage(
                      message: message,
                      isLast: isLast,
                    );
                  },
                );
              },
              loading: () => const AppLoadingIndicator(),
              error: (err, stack) => Center(child: Text('Error: $err')),
            ),
          ),
          _MessageInput(
            controller: _messageController,
            onSend: (text) async {
              await ref.read(maintenanceChatProvider(widget.requestId).notifier).sendMessage(text);
              _messageController.clear();
            },
          ),
        ],
      ),
    );
  }
}

class _TimelineMessage extends StatelessWidget {
  final MaintenanceMessage message;
  final bool isLast;

  const _TimelineMessage({
    required this.message,
    required this.isLast,
  });

  @override
  Widget build(BuildContext context) {
    final isSystem = message.type == 'SYSTEM';

    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Timeline Indicator
          Column(
            children: [
              Container(
                width: 24,
                height: 24,
                decoration: BoxDecoration(
                  color: isSystem
                      ? AppTheme.elevatedSurfaceColor(context)
                      : AppTheme.navyOrCobalt(context),
                  shape: BoxShape.circle,
                  border: Border.all(
                    color: AppTheme.scaffoldColor(context),
                    width: 2,
                  ),
                ),
                child: Center(
                  child: Icon(
                    isSystem ? Icons.info_outline : Icons.person,
                    size: 12,
                    color: isSystem ? AppTheme.inkSecondary(context) : Colors.white,
                  ),
                ),
              ),
              if (!isLast)
                Expanded(
                  child: Container(
                    width: 1,
                    color: AppTheme.hairlineBorder(context),
                  ),
                ),
            ],
          ),
          const SizedBox(width: 16),
          // Content
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(bottom: 32),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Text(
                        isSystem ? 'SYSTEM' : (message.sender?['name'] ?? 'Tenant'),
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w900,
                          color: isSystem
                              ? AppTheme.inkSecondary(context)
                              : AppTheme.inkPrimary(context),
                          letterSpacing: 0.5,
                        ),
                      ),
                      const SizedBox(width: 8),
                      Text(
                        DateFormat.jm().format(message.createdAt),
                        style: TextStyle(
                          fontSize: 10,
                          color: AppTheme.inkSecondary(context),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  if (isSystem)
                    Text(
                      message.content,
                      style: TextStyle(
                        fontSize: 13,
                        color: AppTheme.inkSecondary(context),
                        fontStyle: FontStyle.italic,
                      ),
                    )
                  else
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: AppTheme.surfaceColor(context),
                        borderRadius: const BorderRadius.only(
                          topRight: Radius.circular(16),
                          bottomLeft: Radius.circular(16),
                          bottomRight: Radius.circular(16),
                        ),
                        border: Border.all(color: AppTheme.hairlineBorder(context)),
                      ),
                      child: Text(
                        message.content,
                        style: TextStyle(
                          fontSize: 14,
                          height: 1.4,
                          color: AppTheme.inkPrimary(context),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _MessageInput extends StatelessWidget {
  final TextEditingController controller;
  final Function(String) onSend;

  const _MessageInput({
    required this.controller,
    required this.onSend,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: EdgeInsets.fromLTRB(20, 12, 20, 12 + MediaQuery.of(context).padding.bottom),
      decoration: BoxDecoration(
        color: AppTheme.surfaceColor(context),
        border: Border(top: BorderSide(color: AppTheme.hairlineBorder(context))),
      ),
      child: Row(
        children: [
          Expanded(
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              decoration: BoxDecoration(
                color: AppTheme.elevatedSurfaceColor(context),
                borderRadius: BorderRadius.circular(24),
                border: Border.all(color: AppTheme.hairlineBorder(context)),
              ),
              child: TextField(
                controller: controller,
                decoration: InputDecoration(
                  hintText: 'Type a message...',
                  filled: false,
                  border: InputBorder.none,
                  enabledBorder: InputBorder.none,
                  focusedBorder: InputBorder.none,
                  hintStyle: TextStyle(
                    fontSize: 14,
                    color: AppTheme.inkSecondary(context),
                  ),
                ),
                style: TextStyle(
                  fontSize: 14,
                  color: AppTheme.inkPrimary(context),
                ),
                textCapitalization: TextCapitalization.sentences,
              ),
            ),
          ),
          const SizedBox(width: 8),
          IconButton(
            onPressed: () => onSend(controller.text),
            icon: const Icon(Icons.send),
            color: AppTheme.cobalt(context),
          ),
        ],
      ),
    );
  }
}
