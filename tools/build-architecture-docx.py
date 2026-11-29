from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image
from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor


WORKSPACE = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path.cwd()
SOURCE_IMAGE = WORKSPACE / "HosCli_3層構成_ER図_2026-11-08.png"
OUTPUT_DOCX = WORKSPACE / "HosCli_Supabase_3層構成_ER図_2026-11-08.docx"
ASSET_DIR = WORKSPACE / ".docx-build" / "figures"


def crop_figure(name: str, top: int, height: int) -> Path:
    ASSET_DIR.mkdir(parents=True, exist_ok=True)
    output = ASSET_DIR / name
    with Image.open(SOURCE_IMAGE) as source:
        source.crop((0, top, source.width, top + height)).save(output, "PNG")
    return output


def set_font(run, name: str = "Yu Gothic", size: float | None = None) -> None:
    run.font.name = name
    run._element.get_or_add_rPr().get_or_add_rFonts().set(qn("w:eastAsia"), name)
    if size is not None:
        run.font.size = Pt(size)


def set_cell_shading(cell, fill: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shading = tc_pr.find(qn("w:shd"))
    if shading is None:
        shading = OxmlElement("w:shd")
        tc_pr.append(shading)
    shading.set(qn("w:fill"), fill)


def set_cell_margins(cell, top: int = 100, start: int = 120, bottom: int = 100, end: int = 120) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_mar = tc_pr.first_child_found_in("w:tcMar")
    if tc_mar is None:
        tc_mar = OxmlElement("w:tcMar")
        tc_pr.append(tc_mar)
    for margin, value in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = tc_mar.find(qn(f"w:{margin}"))
        if node is None:
            node = OxmlElement(f"w:{margin}")
            tc_mar.append(node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def set_table_borders(table, color: str = "D9D9D9", size: str = "8") -> None:
    tbl_pr = table._tbl.tblPr
    borders = tbl_pr.first_child_found_in("w:tblBorders")
    if borders is None:
        borders = OxmlElement("w:tblBorders")
        tbl_pr.append(borders)
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        tag = borders.find(qn(f"w:{edge}"))
        if tag is None:
            tag = OxmlElement(f"w:{edge}")
            borders.append(tag)
        tag.set(qn("w:val"), "single")
        tag.set(qn("w:sz"), size)
        tag.set(qn("w:color"), color)


def style_document(document: Document) -> None:
    section = document.sections[0]
    section.page_width = Inches(8.5)
    section.page_height = Inches(11)
    section.orientation = WD_ORIENT.PORTRAIT
    section.top_margin = Inches(0.55)
    section.bottom_margin = Inches(0.55)
    section.left_margin = Inches(0.65)
    section.right_margin = Inches(0.65)

    normal = document.styles["Normal"]
    normal.font.name = "Yu Gothic"
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), "Yu Gothic")
    normal.font.size = Pt(11)
    normal.font.color.rgb = RGBColor(30, 41, 59)
    normal.paragraph_format.space_after = Pt(8)
    normal.paragraph_format.line_spacing = 1.25

    title = document.styles["Title"]
    title.font.name = "Yu Gothic"
    title._element.rPr.rFonts.set(qn("w:eastAsia"), "Yu Gothic")
    title.font.size = Pt(24)
    title.font.bold = True
    title.font.color.rgb = RGBColor(0, 0, 0)
    title.paragraph_format.space_after = Pt(8)
    if title._element.pPr is not None:
        border = title._element.pPr.find(qn("w:pBdr"))
        if border is not None:
            title._element.pPr.remove(border)

    for style_name, size in (("Heading 1", 17), ("Heading 2", 13)):
        style = document.styles[style_name]
        style.font.name = "Yu Gothic"
        style._element.rPr.rFonts.set(qn("w:eastAsia"), "Yu Gothic")
        style.font.size = Pt(size)
        style.font.bold = True
        style.font.color.rgb = RGBColor(0, 0, 0)
        style.paragraph_format.keep_with_next = True
        style.paragraph_format.space_before = Pt(6)
        style.paragraph_format.space_after = Pt(6)


def add_text(document: Document, text: str, *, bold: bool = False, align=None, size: float | None = None):
    paragraph = document.add_paragraph()
    if align is not None:
        paragraph.alignment = align
    run = paragraph.add_run(text)
    set_font(run, size=size)
    run.bold = bold
    return paragraph


def add_figure_page(document: Document, heading: str, description: str, image_path: Path, width: float, alt_text: str, note: str) -> None:
    document.add_heading(heading, level=1)
    caption = add_text(document, description, size=9.5)
    caption.paragraph_format.keep_with_next = True
    caption.paragraph_format.space_after = Pt(5)

    paragraph = document.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    paragraph.paragraph_format.keep_with_next = True
    run = paragraph.add_run()
    inline_shape = run.add_picture(str(image_path), width=Inches(width))
    inline_shape._inline.docPr.set("descr", alt_text)
    inline_shape._inline.docPr.set("title", heading)

    note_paragraph = add_text(document, f"要点  {note}", bold=True, size=9.5)
    note_paragraph.paragraph_format.space_before = Pt(4)
    note_paragraph.paragraph_format.space_after = Pt(0)
    note_paragraph.runs[0].font.color.rgb = RGBColor(15, 81, 50)


def build_document() -> None:
    architecture = crop_figure("architecture.png", 215, 1140)
    authentication = crop_figure("authentication-er.png", 1420, 880)
    reservation = crop_figure("reservation-er.png", 2300, 900)

    document = Document()
    style_document(document)

    title = document.add_paragraph(style="Title")
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    title.paragraph_format.space_before = Pt(42)
    title_properties = title._p.get_or_add_pPr()
    title_border = title_properties.find(qn("w:pBdr"))
    if title_border is not None:
        title_properties.remove(title_border)
    set_font(title.add_run("HosCli Supabase 3層構成とER図"), size=24)

    subtitle = add_text(document, "医院予約管理と自動印刷を見据えたシステム構成資料", align=WD_ALIGN_PARAGRAPH.CENTER, size=13)
    subtitle.paragraph_format.space_after = Pt(8)
    metadata = add_text(document, "作成日 2026年11月8日", align=WD_ALIGN_PARAGRAPH.CENTER, size=9.5)
    metadata.runs[0].font.color.rgb = RGBColor(71, 85, 105)
    metadata.paragraph_format.space_after = Pt(34)

    lead = add_text(
        document,
        "この文書は、HosCliをSupabaseへ発展させるときの全体構成と、認証・予約・印刷に関するデータのつながりを、画面で確認できる図としてまとめたものです。",
        bold=True,
        size=12,
    )
    lead.paragraph_format.line_spacing = 1.35
    add_text(
        document,
        "最初に3層クライアントサーバー構成を示し、その後に認証とログイン、予約変更と自動印刷のER図を示します。ER図では主キーと外部キーによる関係、および1、0..1、0..Nの多重度を明示しています。",
    )

    document.add_heading("この文書で確認できること", level=1)
    for item in (
        "医院PC、病院事務PC、管理者PC、印刷PCの役割分担",
        "Node.js API、Supabase Auth、Supabase Postgresの責任範囲",
        "アカウント、医院所属、端末、セッション、監査ログの関係",
        "予約変更履歴、印刷ジョブ、印刷試行の関係",
    ):
        paragraph = document.add_paragraph(style="List Bullet")
        set_font(paragraph.add_run(item), size=10.5)
        paragraph.paragraph_format.space_after = Pt(4)

    document.add_page_break()
    add_figure_page(
        document,
        "1 Supabaseを使う3層構成",
        "PCごとの役割を色分けし、通信経路とサーバー側の責任を示しています。",
        architecture,
        6.65,
        "医院PC、病院事務PC、管理者PC、Node.js API、Supabase Auth、Postgres、印刷PCの3層構成図",
        "ブラウザや印刷PCへSupabaseのsecret keyを配布せず、管理操作と業務ルールはNode.js APIを経由させます。",
    )

    document.add_page_break()
    add_figure_page(
        document,
        "2 認証とログインのER図",
        "Supabase Authを認証情報の正本とし、業務ロール、医院所属、端末、セッション、ログイン制限、監査ログを関連付けます。",
        authentication,
        6.55,
        "auth.users、profiles、clinic_memberships、clinics、app_sessions、login_failure_states、auth_audit_events、registered_devicesのER図",
        "auth.usersとprofilesは1対1です。1人の利用者は0件以上の医院所属、セッション、監査イベントを持てます。",
    )

    document.add_page_break()
    add_figure_page(
        document,
        "3 予約変更と自動印刷のER図",
        "医院別予約、変更履歴、病院側への反映、通知、印刷ジョブ、印刷試行、印刷エージェントの関係を示しています。",
        reservation,
        6.55,
        "clinics、reservations、reservation_events、clinic_notifications、hospital_handoff_tasks、print_jobs、print_attempts、print_agentsのER図",
        "予約変更ごとに履歴を残し、必要な変更イベントに対して最大1件の印刷ジョブを作成します。再試行はprint_attemptsへ複数記録します。",
    )

    document.add_page_break()
    document.add_heading("4 図の読み方と設計上の要点", level=1)
    document.add_heading("多重度の読み方", level=2)
    table = document.add_table(rows=1, cols=2)
    table.autofit = False
    table.columns[0].width = Inches(1.35)
    table.columns[1].width = Inches(5.55)
    set_table_borders(table)
    headers = table.rows[0].cells
    headers[0].text = "表記"
    headers[1].text = "意味"
    for cell in headers:
        set_cell_shading(cell, "1F4E78")
        set_cell_margins(cell)
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        for run in cell.paragraphs[0].runs:
            set_font(run, size=10)
            run.font.color.rgb = RGBColor(255, 255, 255)
            run.bold = True

    for index, (mark, meaning) in enumerate(
        (("1", "必ず1件"), ("0..1", "存在しないか、存在しても1件"), ("0..N", "0件以上の複数件"), ("PK / FK", "主キー / 外部キー。線はキーによる関係を表す")),
        start=1,
    ):
        cells = table.add_row().cells
        cells[0].text = mark
        cells[1].text = meaning
        for cell in cells:
            set_cell_margins(cell)
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            if index % 2 == 0:
                set_cell_shading(cell, "EFF6FB")
            for run in cell.paragraphs[0].runs:
                set_font(run, size=10)
        cells[0].paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER

    document.add_heading("Supabaseでの責任分担", level=2)
    add_text(
        document,
        "認証情報とパスワード検証はSupabase Authが担当します。業務上のロールや初期パスワード変更状態はpublic.profilesで管理します。医院別データはclinic_idで分離し、publicスキーマのテーブルにはRow Level Securityを適用します。監査、失敗状態、セッション、印刷ジョブなどのprivateスキーマはブラウザから直接操作させません。",
        size=10.5,
    )

    document.add_heading("Mermaidの編集用ソース", level=2)
    add_text(
        document,
        "3層構成は hoscli-supabase-architecture.mmd、認証ERは hoscli-supabase-auth-er.mmd、予約と印刷ERは hoscli-supabase-reservation-er.mmd に保存しています。Word文書は閲覧用で、構造を変更するときはMermaidソースとこの文書を同時に更新します。",
        size=10.5,
    )

    document.core_properties.title = "HosCli Supabase 3層構成とER図"
    document.core_properties.subject = "医院予約管理と自動印刷を見据えたシステム構成資料"
    document.core_properties.author = "HosCli"
    document.save(OUTPUT_DOCX)


if __name__ == "__main__":
    build_document()
    print(OUTPUT_DOCX)
