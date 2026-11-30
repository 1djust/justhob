import 'dart:convert';
import 'dart:ui' as ui;

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../network/api_client.dart';
import '../services/lifecycle_service.dart';
import 'package:propertystack_mobile/core/theme/app_theme.dart';

class _RenderedPage {
  final Uint8List pngBytes;
  final int width;
  final int height;

  const _RenderedPage({
    required this.pngBytes,
    required this.width,
    required this.height,
  });
}

class _SigPlacement {
  final String id;
  final int pageIndex;
  Uint8List pngBytes;
  double x;
  double y;
  double w;
  double h;

  _SigPlacement({
    required this.id,
    required this.pageIndex,
    required this.pngBytes,
    required this.x,
    required this.y,
    required this.w,
    required this.h,
  });
}

class _TextAnnotation {
  final String id;
  final int pageIndex;
  String text;
  double x;
  double y;
  double fontSizePt;
  Color color;

  _TextAnnotation({
    required this.id,
    required this.pageIndex,
    required this.text,
    required this.x,
    required this.y,
    required this.fontSizePt,
    required this.color,
  });
}

/// Full-screen dark in-app editor for signing (draw/upload) and typing text
/// onto PDF or image lease agreements. Returns the uploaded/data signed URL.
class DocumentSignatureEditorScreen extends StatefulWidget {
  final String docUrl;
  final String title;

  const DocumentSignatureEditorScreen({
    super.key,
    required this.docUrl,
    this.title = 'Sign & Type on Document',
  });

  @override
  State<DocumentSignatureEditorScreen> createState() =>
      _DocumentSignatureEditorScreenState();
}

class _DocumentSignatureEditorScreenState
    extends State<DocumentSignatureEditorScreen> {
  final ImagePicker _picker = ImagePicker();
  final TextEditingController _textController = TextEditingController();

  bool _loadingDoc = true;
  bool _isSaving = false;
  String? _loadError;
  bool _isPdf = false;
  List<_RenderedPage> _pages = [];
  int _currentPageIndex = 0;

  // Tool mode: 0 = Draw, 1 = Upload, 2 = Type Text
  int _toolTab = 0;

  // Signature drawing / uploaded bytes
  final List<List<Offset>> _strokes = [];
  List<Offset> _activeStroke = [];
  String? _activeDrawnSigId;

  // Placed items
  final List<_SigPlacement> _sigPlacements = [];
  final List<_TextAnnotation> _textAnnotations = [];
  String? _selectedSigId;
  String? _selectedTextId;

  // Text style options
  double _draftFontSize = 13;
  Color _draftColor = AppTheme.brandNavy;

  // Copy/Paste buffer
  _TextAnnotation? _copiedText;
  _SigPlacement? _copiedSig;

  @override
  void initState() {
    super.initState();
    _loadDocument();
  }

  @override
  void dispose() {
    _textController.dispose();
    super.dispose();
  }

  Future<void> _loadDocument() async {
    setState(() {
      _loadingDoc = true;
      _loadError = null;
    });
    try {
      final raw = widget.docUrl.trim();
      final lower = raw.split('?').first.toLowerCase();
      _isPdf = raw.startsWith('data:application/pdf') || lower.endsWith('.pdf');

      Uint8List bytes;
      if (raw.startsWith('data:')) {
        final commaIdx = raw.indexOf(',');
        bytes = base64Decode(commaIdx != -1 ? raw.substring(commaIdx + 1) : raw);
      } else {
        final res = await Dio().get<List<int>>(
          raw,
          options: Options(responseType: ResponseType.bytes),
        );
        bytes = Uint8List.fromList(res.data ?? const []);
      }

      if (_isPdf) {
        final rendered = <_RenderedPage>[];
        await for (final raster in Printing.raster(bytes, dpi: 144)) {
          final png = await raster.toPng();
          rendered.add(
            _RenderedPage(
              pngBytes: png,
              width: raster.width,
              height: raster.height,
            ),
          );
        }
        if (rendered.isEmpty) {
          throw Exception('No pages found in PDF.');
        }
        if (!mounted) return;
        setState(() {
          _pages = rendered;
          _currentPageIndex = rendered.length - 1; // Signature page
          _loadingDoc = false;
        });
      } else {
        final codec = await ui.instantiateImageCodec(bytes);
        final frame = await codec.getNextFrame();
        final img = frame.image;
        final byteData = await img.toByteData(format: ui.ImageByteFormat.png);
        if (byteData == null) {
          throw Exception('Unable to decode agreement image.');
        }
        if (!mounted) return;
        setState(() {
          _pages = [
            _RenderedPage(
              pngBytes: byteData.buffer.asUint8List(),
              width: img.width,
              height: img.height,
            ),
          ];
          _currentPageIndex = 0;
          _loadingDoc = false;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loadingDoc = false;
        _loadError = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  void _addNewSigPlacement(Uint8List bytes, {bool isFromPad = false}) {
    final pageCount =
        _sigPlacements.where((s) => s.pageIndex == _currentPageIndex).length;
    final id = 'sig-${DateTime.now().millisecondsSinceEpoch}';
    final yOffset = (pageCount % 4) * 0.08;
    _sigPlacements.add(
      _SigPlacement(
        id: id,
        pageIndex: _currentPageIndex,
        pngBytes: bytes,
        x: pageCount == 0 ? 0.12 : 0.35,
        y: (0.72 - yOffset).clamp(0.10, 0.85),
        w: 0.30,
        h: 0.11,
      ),
    );
    _selectedSigId = id;
    _selectedTextId = null;
    if (isFromPad) {
      _activeDrawnSigId = id;
    }
  }

  Future<void> _bakeStrokesToPng(Size padSize) async {
    if (_strokes.isEmpty || padSize.width <= 0 || padSize.height <= 0) return;
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    const exportW = 480.0;
    const exportH = 200.0;
    final sx = exportW / padSize.width;
    final sy = exportH / padSize.height;

    final paint = Paint()
      ..color = AppTheme.brandNavy
      ..strokeWidth = 3.5
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..style = PaintingStyle.stroke;

    for (final stroke in _strokes) {
      if (stroke.length < 2) continue;
      final path = Path()..moveTo(stroke.first.dx * sx, stroke.first.dy * sy);
      for (int i = 1; i < stroke.length; i++) {
        path.lineTo(stroke[i].dx * sx, stroke[i].dy * sy);
      }
      canvas.drawPath(path, paint);
    }

    final pic = recorder.endRecording();
    final img = await pic.toImage(exportW.toInt(), exportH.toInt());
    final data = await img.toByteData(format: ui.ImageByteFormat.png);
    if (data == null || !mounted) return;
    final bytes = data.buffer.asUint8List();
    setState(() {
      final existingIdx = _activeDrawnSigId != null
          ? _sigPlacements.indexWhere((s) => s.id == _activeDrawnSigId)
          : -1;
      if (existingIdx != -1) {
        _sigPlacements[existingIdx].pngBytes = bytes;
        _selectedSigId = _sigPlacements[existingIdx].id;
        _selectedTextId = null;
      } else {
        _addNewSigPlacement(bytes, isFromPad: true);
      }
    });
  }

  Future<void> _pickSignatureImage() async {
    try {
      final XFile? picked = await LifecycleService.wrapSystemPicker(
        () => _picker.pickImage(
          source: ImageSource.gallery,
          maxWidth: 1000,
          maxHeight: 600,
          imageQuality: 90,
        ),
      );
      if (picked == null) return;
      final bytes = await picked.readAsBytes();
      if (!mounted) return;
      setState(() {
        _addNewSigPlacement(bytes);
      });
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Failed to pick signature image: $e')),
      );
    }
  }

  void _clearSignature() {
    setState(() {
      _strokes.clear();
      _activeStroke = [];
      _activeDrawnSigId = null;
    });
  }

  void _addTextToPage() {
    final text = _textController.text.trim();
    if (text.isEmpty) return;
    final pageCount =
        _textAnnotations.where((t) => t.pageIndex == _currentPageIndex).length;
    final id = 'txt-${DateTime.now().millisecondsSinceEpoch}';
    setState(() {
      _textAnnotations.add(
        _TextAnnotation(
          id: id,
          pageIndex: _currentPageIndex,
          text: text,
          x: 0.35,
          y: (0.35 + (pageCount % 6) * 0.055).clamp(0.05, 0.85),
          fontSizePt: _draftFontSize,
          color: _draftColor,
        ),
      );
      _selectedTextId = id;
      _selectedSigId = null;
      _textController.clear();
    });
  }

  void _copySelected() {
    if (_selectedTextId != null) {
      final ann = _textAnnotations.firstWhere(
        (t) => t.id == _selectedTextId,
        orElse: () => _TextAnnotation(
          id: '',
          pageIndex: 0,
          text: '',
          x: 0,
          y: 0,
          fontSizePt: 13,
          color: _draftColor,
        ),
      );
      if (ann.id.isNotEmpty) {
        setState(() {
          _copiedText = ann;
          _copiedSig = null;
        });
        Clipboard.setData(ClipboardData(text: ann.text));
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Text copied'),
            duration: Duration(seconds: 1),
          ),
        );
        return;
      }
    }

    final sig = _selectedSigId != null
        ? _sigPlacements.where((s) => s.id == _selectedSigId).firstOrNull
        : _sigPlacements
            .where((s) => s.pageIndex == _currentPageIndex)
            .firstOrNull;
    if (sig != null) {
      setState(() {
        _copiedSig = sig;
        _copiedText = null;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Signature copied'),
          duration: Duration(seconds: 1),
        ),
      );
      return;
    }

    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Tap a text box or signature to copy.')),
    );
  }

  Future<void> _pasteCopied() async {
    if (_copiedText != null) {
      final src = _copiedText!;
      final samePage = src.pageIndex == _currentPageIndex;
      final id = 'txt-${DateTime.now().millisecondsSinceEpoch}';
      setState(() {
        _textAnnotations.add(
          _TextAnnotation(
            id: id,
            pageIndex: _currentPageIndex,
            text: src.text,
            x: samePage ? (src.x + 0.03).clamp(0.0, 0.90) : src.x,
            y: samePage ? (src.y + 0.04).clamp(0.0, 0.92) : src.y,
            fontSizePt: src.fontSizePt,
            color: src.color,
          ),
        );
        _selectedTextId = id;
        _selectedSigId = null;
      });
      return;
    }

    if (_copiedSig != null) {
      final src = _copiedSig!;
      final samePage = src.pageIndex == _currentPageIndex;
      final id = 'sig-${DateTime.now().millisecondsSinceEpoch}';
      setState(() {
        _sigPlacements.add(
          _SigPlacement(
            id: id,
            pageIndex: _currentPageIndex,
            pngBytes: src.pngBytes,
            x: samePage ? (src.x + 0.03).clamp(0.0, 1.0 - src.w) : src.x,
            y: samePage ? (src.y + 0.04).clamp(0.0, 1.0 - src.h) : src.y,
            w: src.w,
            h: src.h,
          ),
        );
        _selectedSigId = id;
        _selectedTextId = null;
      });
      return;
    }

    final clipData = await Clipboard.getData(Clipboard.kTextPlain);
    final clipText = clipData?.text?.trim();
    if (!mounted) return;
    if (clipText != null && clipText.isNotEmpty) {
      final pageCount =
          _textAnnotations.where((t) => t.pageIndex == _currentPageIndex).length;
      final id = 'txt-${DateTime.now().millisecondsSinceEpoch}';
      setState(() {
        _textAnnotations.add(
          _TextAnnotation(
            id: id,
            pageIndex: _currentPageIndex,
            text: clipText,
            x: 0.35,
            y: (0.35 + (pageCount % 6) * 0.055).clamp(0.05, 0.85),
            fontSizePt: _draftFontSize,
            color: _draftColor,
          ),
        );
        _selectedTextId = id;
        _selectedSigId = null;
      });
      return;
    }

    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Nothing copied yet.')),
    );
  }

  void _deleteSelected() {
    if (_selectedTextId != null) {
      setState(() {
        _textAnnotations.removeWhere((t) => t.id == _selectedTextId);
        _selectedTextId = null;
      });
      return;
    }
    if (_selectedSigId != null) {
      setState(() {
        _sigPlacements.removeWhere((s) => s.id == _selectedSigId);
        if (_activeDrawnSigId == _selectedSigId) {
          _strokes.clear();
          _activeStroke = [];
          _activeDrawnSigId = null;
        }
        _selectedSigId = null;
      });
      return;
    }
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Tap a text box or signature to delete.')),
    );
  }

  Future<ui.Image> _decodeImage(Uint8List bytes) async {
    final codec = await ui.instantiateImageCodec(bytes);
    final frame = await codec.getNextFrame();
    return frame.image;
  }

  Future<Uint8List> _compositePage(
    _RenderedPage page,
    int pageIndex,
  ) async {
    final pageSigs =
        _sigPlacements.where((s) => s.pageIndex == pageIndex).toList();
    final pageTexts =
        _textAnnotations.where((t) => t.pageIndex == pageIndex).toList();

    if (pageSigs.isEmpty && pageTexts.isEmpty) {
      return page.pngBytes;
    }

    final baseImg = await _decodeImage(page.pngBytes);
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    final w = page.width.toDouble();
    final h = page.height.toDouble();

    canvas.drawImage(baseImg, Offset.zero, Paint());

    for (final s in pageSigs) {
      final sigImg = await _decodeImage(s.pngBytes);
      final srcRect = Rect.fromLTWH(
        0,
        0,
        sigImg.width.toDouble(),
        sigImg.height.toDouble(),
      );
      final dstRect = Rect.fromLTWH(s.x * w, s.y * h, s.w * w, s.h * h);
      canvas.drawImageRect(sigImg, srcRect, dstRect, Paint());
    }

    for (final t in pageTexts) {
      if (t.text.trim().isEmpty) continue;
      final scaledSize = (t.fontSizePt / 792.0) * h;
      final tp = TextPainter(
        text: TextSpan(
          text: t.text,
          style: TextStyle(
            color: t.color,
            fontSize: scaledSize,
            fontWeight: FontWeight.w500,
          ),
        ),
        textDirection: TextDirection.ltr,
      )..layout();
      tp.paint(canvas, Offset(t.x * w, t.y * h));
    }

    final pic = recorder.endRecording();
    final outImg = await pic.toImage(page.width, page.height);
    final data = await outImg.toByteData(format: ui.ImageByteFormat.png);
    return data?.buffer.asUint8List() ?? page.pngBytes;
  }

  Future<String> _uploadOrDataUrl(
    Uint8List bytes,
    String fileName,
    String contentType,
  ) async {
    try {
      final presignRes = await ApiClient().dio.post(
        '/uploads/presigned-url',
        data: {
          'fileName': fileName,
          'contentType': contentType,
          'bucket': 'uploads',
        },
      );
      final signedUrl = presignRes.data['signedUrl'] as String;
      final publicUrl = presignRes.data['publicUrl'] as String;
      await Dio().put(
        signedUrl,
        data: Stream.fromIterable([bytes]),
        options: Options(
          headers: {
            'Content-Type': contentType,
            'Content-Length': bytes.length,
          },
        ),
      );
      return publicUrl;
    } catch (_) {
      return 'data:$contentType;base64,${base64Encode(bytes)}';
    }
  }

  Future<void> _saveAndFinish() async {
    if (_sigPlacements.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Please draw or upload your signature first.'),
        ),
      );
      return;
    }

    setState(() => _isSaving = true);
    try {
      if (_isPdf) {
        final pdf = pw.Document();
        for (int i = 0; i < _pages.length; i++) {
          final p = _pages[i];
          final compositedPng = await _compositePage(p, i);
          final memImg = pw.MemoryImage(compositedPng);
          pdf.addPage(
            pw.Page(
              pageFormat: PdfPageFormat(
                p.width.toDouble() * 72 / 144,
                p.height.toDouble() * 72 / 144,
              ),
              margin: pw.EdgeInsets.zero,
              build: (_) => pw.Image(memImg, fit: pw.BoxFit.fill),
            ),
          );
        }
        final outPdfBytes = await pdf.save();
        final url = await _uploadOrDataUrl(
          Uint8List.fromList(outPdfBytes),
          'signed-lease-${DateTime.now().millisecondsSinceEpoch}.pdf',
          'application/pdf',
        );
        if (mounted) Navigator.of(context).pop(url);
      } else {
        final compositedPng = await _compositePage(_pages.first, 0);
        final url = await _uploadOrDataUrl(
          compositedPng,
          'signed-lease-${DateTime.now().millisecondsSinceEpoch}.png',
          'image/png',
        );
        if (mounted) Navigator.of(context).pop(url);
      }
    } catch (e) {
      if (mounted) {
        setState(() => _isSaving = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to save signed document: $e')),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final currentPage = _pages.isNotEmpty ? _pages[_currentPageIndex] : null;
    final selectedText = _selectedTextId != null
        ? _textAnnotations.where((t) => t.id == _selectedTextId).firstOrNull
        : null;

    return Scaffold(
      backgroundColor: const Color(0xFF09090B),
      appBar: AppBar(
        backgroundColor: const Color(0xFF09090B),
        foregroundColor: Colors.white,
        iconTheme: const IconThemeData(color: Colors.white),
        leading: IconButton(
          icon: const Icon(Icons.close_rounded, color: Colors.white),
          onPressed: _isSaving ? null : () => Navigator.of(context).pop(),
        ),
        title: Text(
          widget.title,
          style: const TextStyle(
            fontSize: 15,
            fontWeight: FontWeight.w700,
            color: Colors.white,
          ),
        ),
        actions: [
          TextButton(
            onPressed: (_isSaving || _loadingDoc || _sigPlacements.isEmpty)
                ? null
                : _saveAndFinish,
            child: _isSaving
                ? const SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Text(
                    'Done',
                    style: TextStyle(
                      color: Color(0xFF60A5FA),
                      fontWeight: FontWeight.w700,
                      fontSize: 14,
                    ),
                  ),
          ),
        ],
      ),
      body: Column(
        children: [
          // Document Stage
          Expanded(
            child: _loadingDoc
                ? const Center(
                    child: CircularProgressIndicator(color: Colors.white),
                  )
                : _loadError != null
                    ? Center(
                        child: Padding(
                          padding: const EdgeInsets.all(24),
                          child: Text(
                            _loadError!,
                            style: const TextStyle(color: Colors.white70),
                            textAlign: TextAlign.center,
                          ),
                        ),
                      )
                    : currentPage == null
                        ? const SizedBox.shrink()
                        : InteractiveViewer(
                            minScale: 0.8,
                            maxScale: 3.5,
                            child: Center(
                              child: Padding(
                                padding: const EdgeInsets.all(12),
                                child: AspectRatio(
                                  aspectRatio:
                                      currentPage.width / currentPage.height,
                                  child: LayoutBuilder(
                                    builder: (ctx, constraints) {
                                      final stageW = constraints.maxWidth;
                                      final stageH = constraints.maxHeight;
                                      return GestureDetector(
                                        onTap: () {
                                          setState(() {
                                            _selectedSigId = null;
                                            _selectedTextId = null;
                                          });
                                        },
                                        child: Stack(
                                          clipBehavior: Clip.none,
                                          children: [
                                            Positioned.fill(
                                              child: Container(
                                                color: Colors.white,
                                                child: Image.memory(
                                                  currentPage.pngBytes,
                                                  fit: BoxFit.fill,
                                                ),
                                              ),
                                            ),
                                            // Text Annotations on this page
                                            ..._textAnnotations
                                                .where((t) =>
                                                    t.pageIndex ==
                                                    _currentPageIndex)
                                                .map((ann) {
                                              final isSel =
                                                  _selectedTextId == ann.id;
                                              final fontPx =
                                                  (ann.fontSizePt / 792.0) *
                                                      stageH;
                                              return Positioned(
                                                left: ann.x * stageW,
                                                top: ann.y * stageH,
                                                child: GestureDetector(
                                                  onTap: () {
                                                    setState(() {
                                                      _selectedTextId = ann.id;
                                                      _selectedSigId = null;
                                                    });
                                                  },
                                                  onPanUpdate: (d) {
                                                    setState(() {
                                                      _selectedTextId = ann.id;
                                                      _selectedSigId = null;
                                                      ann.x = (ann.x +
                                                              d.delta.dx /
                                                                  stageW)
                                                          .clamp(0.0, 0.92);
                                                      ann.y = (ann.y +
                                                              d.delta.dy /
                                                                  stageH)
                                                          .clamp(0.0, 0.94);
                                                    });
                                                  },
                                                  child: Container(
                                                    padding: const EdgeInsets
                                                        .symmetric(
                                                      horizontal: 4,
                                                      vertical: 2,
                                                    ),
                                                    decoration: BoxDecoration(
                                                      color: isSel
                                                          ? AppTheme.brandCobalt
                                                              .withValues(
                                                                  alpha: 0.10)
                                                          : Colors.transparent,
                                                      border: Border.all(
                                                        color: isSel
                                                            ? AppTheme
                                                                .brandCobalt
                                                            : Colors.grey
                                                                .shade400,
                                                        width: 1,
                                                      ),
                                                      borderRadius:
                                                          BorderRadius.circular(
                                                              3),
                                                    ),
                                                    child: Row(
                                                      mainAxisSize:
                                                          MainAxisSize.min,
                                                      children: [
                                                        Text(
                                                          ann.text,
                                                          style: TextStyle(
                                                            color: ann.color,
                                                            fontSize: fontPx,
                                                            fontWeight:
                                                                FontWeight.w500,
                                                          ),
                                                        ),
                                                        if (isSel) ...[
                                                          const SizedBox(
                                                              width: 6),
                                                          GestureDetector(
                                                            onTap: () {
                                                              setState(() {
                                                                _textAnnotations
                                                                    .removeWhere(
                                                                  (t) =>
                                                                      t.id ==
                                                                      ann.id,
                                                                );
                                                                _selectedTextId =
                                                                    null;
                                                              });
                                                            },
                                                            child: const Icon(
                                                              Icons.cancel,
                                                              size: 14,
                                                              color: Color(
                                                                  0xFFDC2626),
                                                            ),
                                                          ),
                                                        ],
                                                      ],
                                                    ),
                                                  ),
                                                ),
                                              );
                                            }),
                                            // Signature Placements on this page
                                            ..._sigPlacements
                                                .where((s) =>
                                                    s.pageIndex ==
                                                    _currentPageIndex)
                                                .map((sig) {
                                                final isSel =
                                                    _selectedSigId == sig.id;
                                                return Positioned(
                                                  left: sig.x * stageW,
                                                  top: sig.y * stageH,
                                                  width: sig.w * stageW,
                                                  height: sig.h * stageH,
                                                  child: GestureDetector(
                                                    onTap: () {
                                                      setState(() {
                                                        _selectedSigId = sig.id;
                                                        _selectedTextId = null;
                                                      });
                                                    },
                                                    onPanUpdate: (d) {
                                                      setState(() {
                                                        _selectedSigId = sig.id;
                                                        _selectedTextId = null;
                                                        sig.x = (sig.x +
                                                                d.delta.dx /
                                                                    stageW)
                                                            .clamp(
                                                                0.0,
                                                                1.0 - sig.w);
                                                        sig.y = (sig.y +
                                                                d.delta.dy /
                                                                    stageH)
                                                            .clamp(
                                                                0.0,
                                                                1.0 - sig.h);
                                                      });
                                                    },
                                                    child: Container(
                                                      decoration: BoxDecoration(
                                                        border: Border.all(
                                                          color: isSel
                                                              ? AppTheme
                                                                  .brandCobalt
                                                              : const Color(
                                                                  0xFF60A5FA),
                                                          width: 1.8,
                                                        ),
                                                        color: AppTheme
                                                            .brandCobalt
                                                            .withValues(
                                                                alpha: 0.06),
                                                      ),
                                                      child: Stack(
                                                        clipBehavior: Clip.none,
                                                        children: [
                                                          Positioned.fill(
                                                            child: Image.memory(
                                                              sig.pngBytes,
                                                              fit: BoxFit
                                                                  .contain,
                                                            ),
                                                          ),
                                                          if (isSel ||
                                                              _sigPlacements
                                                                      .length >
                                                                  1)
                                                            Positioned(
                                                              top: -8,
                                                              right: -8,
                                                              child:
                                                                  GestureDetector(
                                                                onTap: () {
                                                                  setState(() {
                                                                    _sigPlacements
                                                                        .removeWhere(
                                                                      (p) =>
                                                                          p.id ==
                                                                          sig.id,
                                                                    );
                                                                    if (_selectedSigId ==
                                                                        sig.id) {
                                                                      _selectedSigId =
                                                                          null;
                                                                    }
                                                                    if (_activeDrawnSigId ==
                                                                        sig.id) {
                                                                      _strokes
                                                                          .clear();
                                                                      _activeStroke =
                                                                          [];
                                                                      _activeDrawnSigId =
                                                                          null;
                                                                    }
                                                                  });
                                                                },
                                                                child:
                                                                    const CircleAvatar(
                                                                  radius: 9,
                                                                  backgroundColor:
                                                                      Color(
                                                                          0xFFDC2626),
                                                                  child: Icon(
                                                                    Icons.close,
                                                                    size: 11,
                                                                    color: Colors
                                                                        .white,
                                                                  ),
                                                                ),
                                                              ),
                                                            ),
                                                          // Bottom-right resize handle
                                                          Positioned(
                                                            right: -6,
                                                            bottom: -6,
                                                            child:
                                                                GestureDetector(
                                                              onPanUpdate: (d) {
                                                                setState(() {
                                                                  sig.w = (sig
                                                                              .w +
                                                                          d.delta.dx /
                                                                              stageW)
                                                                      .clamp(
                                                                          0.08,
                                                                          1.0 -
                                                                              sig.x);
                                                                  sig.h = (sig
                                                                              .h +
                                                                          d.delta.dy /
                                                                              stageH)
                                                                      .clamp(
                                                                          0.04,
                                                                          1.0 -
                                                                              sig.y);
                                                                });
                                                              },
                                                              child: Container(
                                                                width: 16,
                                                                height: 16,
                                                                decoration:
                                                                    BoxDecoration(
                                                                  color: AppTheme
                                                                      .brandCobalt,
                                                                  border: Border
                                                                      .all(
                                                                    color: Colors
                                                                        .white,
                                                                    width: 1.5,
                                                                  ),
                                                                  borderRadius:
                                                                      BorderRadius
                                                                          .circular(
                                                                              3),
                                                                ),
                                                              ),
                                                            ),
                                                          ),
                                                        ],
                                                      ),
                                                    ),
                                                  ),
                                                );
                                              }),
                                          ],
                                        ),
                                      );
                                    },
                                  ),
                                ),
                              ),
                            ),
                          ),
          ),

          // Page & Copy/Paste/Delete Strip
          Container(
            color: const Color(0xFF18181B),
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: ConstrainedBox(
                constraints: BoxConstraints(
                  minWidth: MediaQuery.of(context).size.width - 16,
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (_pages.length > 1) ...[
                          IconButton(
                            icon: const Icon(Icons.chevron_left, color: Colors.white),
                            visualDensity: VisualDensity.compact,
                            onPressed: _currentPageIndex > 0
                                ? () => setState(() => _currentPageIndex--)
                                : null,
                          ),
                          Text(
                            'Page ${_currentPageIndex + 1}/${_pages.length}',
                            style: const TextStyle(color: Colors.white70, fontSize: 12),
                          ),
                          IconButton(
                            icon: const Icon(Icons.chevron_right, color: Colors.white),
                            visualDensity: VisualDensity.compact,
                            onPressed: _currentPageIndex < _pages.length - 1
                                ? () => setState(() => _currentPageIndex++)
                                : null,
                          ),
                        ] else
                          const Padding(
                            padding: EdgeInsets.only(left: 4),
                            child: Text(
                              'Drag items to position',
                              style: TextStyle(color: Colors.white54, fontSize: 11),
                            ),
                          ),
                      ],
                    ),
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        TextButton.icon(
                          onPressed: _copySelected,
                          icon: const Icon(Icons.copy_rounded, size: 15),
                          label: const Text('Copy', style: TextStyle(fontSize: 12)),
                          style: TextButton.styleFrom(
                            foregroundColor: Colors.white70,
                            visualDensity: VisualDensity.compact,
                          ),
                        ),
                        TextButton.icon(
                          onPressed: _pasteCopied,
                          icon: const Icon(Icons.paste_rounded, size: 15),
                          label: const Text('Paste', style: TextStyle(fontSize: 12)),
                          style: TextButton.styleFrom(
                            foregroundColor: Colors.white70,
                            visualDensity: VisualDensity.compact,
                          ),
                        ),
                        TextButton.icon(
                          onPressed: (_selectedTextId != null || _selectedSigId != null)
                              ? _deleteSelected
                              : null,
                          icon: const Icon(Icons.delete_outline_rounded, size: 16),
                          label: const Text('Delete', style: TextStyle(fontSize: 12)),
                          style: TextButton.styleFrom(
                            foregroundColor: const Color(0xFFF87171),
                            disabledForegroundColor: Colors.white24,
                            visualDensity: VisualDensity.compact,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),

          // Bottom Tool Panel
          Container(
            color: const Color(0xFF111114),
            padding: EdgeInsets.only(
              left: 12,
              right: 12,
              top: 8,
              bottom: MediaQuery.of(context).padding.bottom + 10,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  children: [
                    _buildTabButton(0, 'Draw'),
                    const SizedBox(width: 6),
                    _buildTabButton(1, 'Upload'),
                    const SizedBox(width: 6),
                    _buildTabButton(2, 'Type Text'),
                  ],
                ),
                const SizedBox(height: 10),
                if (_toolTab == 0)
                  Column(
                    children: [
                      LayoutBuilder(
                        builder: (ctx, box) {
                          final padSize = Size(box.maxWidth, 100);
                          return Container(
                            width: double.infinity,
                            height: 100,
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: GestureDetector(
                              onPanStart: (d) {
                                setState(() {
                                  _activeStroke = [d.localPosition];
                                  _strokes.add(_activeStroke);
                                });
                              },
                              onPanUpdate: (d) {
                                setState(() {
                                  _activeStroke.add(d.localPosition);
                                });
                              },
                              onPanEnd: (_) => _bakeStrokesToPng(padSize),
                              child: CustomPaint(
                                painter: _SignaturePadPainter(_strokes),
                              ),
                            ),
                          );
                        },
                      ),
                      const SizedBox(height: 6),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          const Expanded(
                            child: Text(
                              'Draw above; tap New Pad to draw a 2nd signature',
                              style: TextStyle(color: Colors.white54, fontSize: 11),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          TextButton(
                            onPressed: _clearSignature,
                            style: TextButton.styleFrom(
                              foregroundColor: Colors.white70,
                              visualDensity: VisualDensity.compact,
                            ),
                            child: const Text('New Pad'),
                          ),
                        ],
                      ),
                    ],
                  )
                else if (_toolTab == 1)
                  Row(
                    children: [
                      Expanded(
                        child: ElevatedButton.icon(
                          onPressed: _pickSignatureImage,
                          icon: const Icon(Icons.upload_file_rounded, size: 18),
                          label: Text(
                            _sigPlacements.isEmpty
                                ? 'Choose Signature Image'
                                : 'Upload Another Signature (${_sigPlacements.length})',
                          ),
                          style: ElevatedButton.styleFrom(
                            backgroundColor: AppTheme.brandCobalt,
                            foregroundColor: Colors.white,
                          ),
                        ),
                      ),
                    ],
                  )
                else
                  Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (selectedText != null)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 6),
                          child: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  'Selected: "${selectedText.text}"',
                                  style: const TextStyle(
                                    color: Color(0xFF60A5FA),
                                    fontSize: 11,
                                  ),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                              TextButton(
                                onPressed: () {
                                  setState(() {
                                    _textAnnotations.removeWhere(
                                      (t) => t.id == selectedText.id,
                                    );
                                    _selectedTextId = null;
                                  });
                                },
                                style: TextButton.styleFrom(
                                  foregroundColor: const Color(0xFFF87171),
                                  visualDensity: VisualDensity.compact,
                                ),
                                child: const Text('Delete'),
                              ),
                            ],
                          ),
                        ),
                      Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: _textController,
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 13,
                              ),
                              decoration: InputDecoration(
                                hintText: 'Type name, address, date...',
                                hintStyle: const TextStyle(
                                  color: Colors.white38,
                                  fontSize: 12,
                                ),
                                isDense: true,
                                contentPadding: const EdgeInsets.symmetric(
                                  horizontal: 12,
                                  vertical: 10,
                                ),
                                filled: true,
                                fillColor: const Color(0xFF18181B),
                                border: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(8),
                                  borderSide: const BorderSide(
                                    color: Color(0xFF3F3F46),
                                  ),
                                ),
                              ),
                              onSubmitted: (_) => _addTextToPage(),
                            ),
                          ),
                          const SizedBox(width: 8),
                          ElevatedButton(
                            onPressed: _addTextToPage,
                            style: ElevatedButton.styleFrom(
                              minimumSize: const Size(68, 40),
                              backgroundColor: AppTheme.brandCobalt,
                              foregroundColor: Colors.white,
                              padding: const EdgeInsets.symmetric(
                                horizontal: 14,
                                vertical: 10,
                              ),
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(8),
                              ),
                            ),
                            child: const Text('Place'),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: Wrap(
                              spacing: 6,
                              runSpacing: 4,
                              children: [10.0, 13.0, 16.0, 20.0].map((sz) {
                                final active = _draftFontSize == sz;
                                return GestureDetector(
                                  onTap: () {
                                    setState(() {
                                      _draftFontSize = sz;
                                      if (selectedText != null) {
                                        selectedText.fontSizePt = sz;
                                      }
                                    });
                                  },
                                  child: Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 10,
                                      vertical: 5,
                                    ),
                                    decoration: BoxDecoration(
                                      color: active
                                          ? AppTheme.brandCobalt
                                          : const Color(0xFF18181B),
                                      borderRadius: BorderRadius.circular(6),
                                      border: Border.all(
                                        color: active
                                            ? const Color(0xFF3B82F6)
                                            : const Color(0xFF3F3F46),
                                      ),
                                    ),
                                    child: Text(
                                      '${sz.toInt()}pt',
                                      style: TextStyle(
                                        fontSize: 11,
                                        fontWeight: FontWeight.w600,
                                        color: active
                                            ? Colors.white
                                            : Colors.white70,
                                      ),
                                    ),
                                  ),
                                );
                              }).toList(),
                            ),
                          ),
                          ...[
                            AppTheme.brandNavy,
                            const Color(0xFF1D4ED8),
                          ].map((c) {
                            final active = _draftColor == c;
                            return GestureDetector(
                              onTap: () {
                                setState(() {
                                  _draftColor = c;
                                  if (selectedText != null) {
                                    selectedText.color = c;
                                  }
                                });
                              },
                              child: Container(
                                margin: const EdgeInsets.only(left: 6),
                                width: 22,
                                height: 22,
                                decoration: BoxDecoration(
                                  color: c,
                                  shape: BoxShape.circle,
                                  border: Border.all(
                                    color: active
                                        ? Colors.white
                                        : Colors.white24,
                                    width: 2,
                                  ),
                                ),
                              ),
                            );
                          }),
                        ],
                      ),
                    ],
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildTabButton(int index, String label) {
    final active = _toolTab == index;
    return Expanded(
      child: GestureDetector(
        onTap: () => setState(() => _toolTab = index),
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 8),
          decoration: BoxDecoration(
            color: active ? AppTheme.brandCobalt : const Color(0xFF18181B),
            borderRadius: BorderRadius.circular(8),
          ),
          alignment: Alignment.center,
          child: Text(
            label,
            style: TextStyle(
              color: active ? Colors.white : Colors.white60,
              fontSize: 12,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ),
    );
  }
}

class _SignaturePadPainter extends CustomPainter {
  final List<List<Offset>> strokes;

  const _SignaturePadPainter(this.strokes);

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = AppTheme.brandNavy
      ..strokeWidth = 3.0
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..style = PaintingStyle.stroke;

    for (final stroke in strokes) {
      if (stroke.length < 2) continue;
      final path = Path()..moveTo(stroke.first.dx, stroke.first.dy);
      for (int i = 1; i < stroke.length; i++) {
        path.lineTo(stroke[i].dx, stroke[i].dy);
      }
      canvas.drawPath(path, paint);
    }
  }

  @override
  bool shouldRepaint(covariant _SignaturePadPainter oldDelegate) => true;
}
