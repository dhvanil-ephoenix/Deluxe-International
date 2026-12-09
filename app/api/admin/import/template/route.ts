import { NextResponse } from "next/server";
import ExcelJS from "exceljs";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "Deluxe Inventory";
    workbook.created = new Date();

    const sheet = workbook.addWorksheet("Product Import Template");

    // Define column headers
    sheet.columns = [
      { header: "Product Name", key: "productName", width: 28 },
      { header: "Product Image", key: "productImageUrl", width: 34 },
      { header: "Variant Image", key: "variantImageUrl", width: 34 },
      { header: "Finish", key: "finish", width: 18 },
      { header: "Size", key: "size", width: 16 },
      { header: "Total Units", key: "totalUnits", width: 14 },
      { header: "Net Weight", key: "netWeight", width: 20 },
      { header: "Gross Weight", key: "grossWeight", width: 22 },
    ];

    // Style the header row
    const headerRow = sheet.getRow(1);
    headerRow.height = 26;
    headerRow.eachCell((cell) => {
      cell.font = { name: "Arial", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF142B4A" }, // Deluxe dark navy brand
      };
      cell.alignment = { vertical: "middle", horizontal: "center" };
      cell.border = {
        top: { style: "thin", color: { argb: "FFCBD5E1" } },
        bottom: { style: "medium", color: { argb: "FF3478F6" } },
        left: { style: "thin", color: { argb: "FFCBD5E1" } },
        right: { style: "thin", color: { argb: "FFCBD5E1" } },
      };
    });

    // Add sample rows showing grouping by Product Name
    const sampleRows = [
      {
        productName: "Concealed Hinge 3D",
        productImageUrl: "",
        variantImageUrl: "",
        finish: "SS Satin",
        size: "4 Inch",
        totalUnits: 500,
        netWeight: 0.35,
        grossWeight: 0.38,
      },
      {
        productName: "Concealed Hinge 3D",
        productImageUrl: "",
        variantImageUrl: "",
        finish: "Matt Black",
        size: "4 Inch",
        totalUnits: 350,
        netWeight: 0.35,
        grossWeight: 0.38,
      },
      {
        productName: "Concealed Hinge 3D",
        productImageUrl: "",
        variantImageUrl: "",
        finish: "Rose Gold",
        size: "5 Inch",
        totalUnits: 200,
        netWeight: 0.48,
        grossWeight: 0.52,
      },
      {
        productName: "Heavy Duty Drawer Slide",
        productImageUrl: "",
        variantImageUrl: "",
        finish: "Zinc Plated",
        size: "18 Inch",
        totalUnits: 150,
        netWeight: 1.15,
        grossWeight: 1.25,
      },
    ];

    sampleRows.forEach((row) => {
      const addedRow = sheet.addRow(row);
      addedRow.height = 20;
      addedRow.alignment = { vertical: "middle" };
    });

    const buffer = await workbook.xlsx.writeBuffer();

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition":
          'attachment; filename="deluxe_product_import_template.xlsx"',
      },
    });
  } catch (error) {
    console.error("Failed to generate import template:", error);
    return NextResponse.json(
      { error: "Failed to generate Excel template" },
      { status: 500 }
    );
  }
}

