import 'package:flutter/widgets.dart';
import 'package:markdown/markdown.dart' as md;

import '../tokens/colors.dart';
import '../tokens/tokens.dart';

/// 纯 Widget Markdown 渲染器（零 Material，基于 `package:markdown` AST）。
///
/// 遵循 docs/04 VC-8：支持标题、段落、加粗/斜体、列表、引用、行内代码；
/// 不渲染外链图片与复杂 HTML。
final class CbrMarkdown extends StatelessWidget {
  const CbrMarkdown({required this.data, super.key});

  final String data;

  @override
  Widget build(BuildContext context) {
    final p = CbrPalette.of(context);
    final doc = md.Document(encodeHtml: false);
    final nodes = doc.parseLines(data.split('\n'));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (var i = 0; i < nodes.length; i++) ...[
          _buildBlock(nodes[i], p),
          if (i < nodes.length - 1) const SizedBox(height: CbrSpace.s2),
        ],
      ],
    );
  }

  Widget _buildBlock(md.Node node, CbrPalette p) {
    if (node is md.Text) {
      return Text(
        node.text,
        style: CbrType.body.copyWith(color: p.textPrimary),
      );
    }
    if (node is! md.Element) {
      return const SizedBox.shrink();
    }
    switch (node.tag) {
      case 'h1':
      case 'h2':
        return Text(
          node.textContent,
          style: CbrType.headline2.copyWith(color: p.textPrimary),
        );
      case 'h3':
      case 'h4':
        return Text(
          node.textContent,
          style: CbrType.title.copyWith(color: p.textPrimary),
        );
      case 'blockquote':
        return Container(
          padding: const EdgeInsets.only(left: CbrSpace.s3),
          decoration: BoxDecoration(
            border: Border(left: BorderSide(color: p.borderStrong, width: 2)),
          ),
          child: Text(
            node.textContent,
            style: CbrType.body.copyWith(color: p.textSecondary),
          ),
        );
      case 'ul':
      case 'ol':
        final items = node.children?.whereType<md.Element>().toList() ?? [];
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (var i = 0; i < items.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: CbrSpace.s1),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SizedBox(
                      width: 18,
                      child: Text(
                        node.tag == 'ol' ? '${i + 1}.' : '•',
                        style: CbrType.body.copyWith(color: p.textTertiary),
                      ),
                    ),
                    Expanded(
                      child: RichText(
                        text: TextSpan(
                          children: _buildInlines(
                            items[i].children ?? const [],
                            CbrType.body.copyWith(color: p.textPrimary),
                            p,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
          ],
        );
      case 'p':
      default:
        return RichText(
          text: TextSpan(
            children: _buildInlines(
              node.children ?? const [],
              CbrType.body.copyWith(color: p.textPrimary),
              p,
            ),
          ),
        );
    }
  }

  List<InlineSpan> _buildInlines(
    List<md.Node> nodes,
    TextStyle base,
    CbrPalette p,
  ) {
    final spans = <InlineSpan>[];
    for (final n in nodes) {
      if (n is md.Text) {
        spans.add(TextSpan(text: n.text, style: base));
      } else if (n is md.Element) {
        switch (n.tag) {
          case 'strong':
            spans.addAll(
              _buildInlines(
                n.children ?? const [],
                base.copyWith(fontWeight: FontWeight.w600),
                p,
              ),
            );
          case 'em':
            spans.addAll(
              _buildInlines(
                n.children ?? const [],
                base.copyWith(fontStyle: FontStyle.italic),
                p,
              ),
            );
          case 'code':
            spans.add(
              TextSpan(
                text: ' ${n.textContent} ',
                style: CbrType.code.copyWith(
                  color: p.textPrimary,
                  backgroundColor: p.surfaceInset,
                ),
              ),
            );
          default:
            spans.add(TextSpan(text: n.textContent, style: base));
        }
      }
    }
    return spans;
  }
}
