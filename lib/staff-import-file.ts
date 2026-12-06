import readXlsx from "read-excel-file/node";
import { parseDelimited, type Cell } from "@/lib/staff-import";
import { assertZipIsReasonable, ZipTooLargeError } from "@/lib/zip-guard";

export const MAX_IMPORT_FILE_BYTES = 1_000_000;

export class ImportFileError extends Error {}

const isZip = (b: Buffer) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** Reads the first sheet of an .xlsx file or a .csv/.tsv text file into a grid of cells. Server side only. */
export async function readStaffFile(file: { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }): Promise<Cell[][]> {
  if (file.size === 0) throw new ImportFileError("That file is empty.");
  if (file.size > MAX_IMPORT_FILE_BYTES) throw new ImportFileError("That file is too big. Staff lists should be well under 1 MB.");
  const buf = Buffer.from(await file.arrayBuffer());
  const name = file.name.toLowerCase();

  if (isZip(buf)) {
    if (!name.endsWith(".xlsx")) throw new ImportFileError("Please upload an Excel .xlsx file or a .csv file.");
    try {
      assertZipIsReasonable(buf);
      const sheet = (await readXlsx(buf)) as unknown;
      // read-excel-file returns either the rows or [{ sheet, data }] depending on version/options
      const rows = Array.isArray(sheet) && sheet[0] && !Array.isArray(sheet[0]) && "data" in (sheet[0] as object)
        ? (sheet as { data: Cell[][] }[])[0]!.data
        : (sheet as Cell[][]);
      return rows;
    } catch (e) {
      if (e instanceof ZipTooLargeError) throw new ImportFileError("That Excel file is far bigger inside than a staff list should be, so we can't read it. Save only the staff list into a new file and try again.");
      throw new ImportFileError("We couldn't read that Excel file. Try saving it again as .xlsx, or as .csv.");
    }
  }
  if (name.endsWith(".xls")) throw new ImportFileError("Old .xls files aren't supported. In Excel choose File > Save As > Excel Workbook (.xlsx) or CSV.");
  if (buf.includes(0)) throw new ImportFileError("That doesn't look like a spreadsheet or CSV file.");
  if (!/\.(csv|tsv|txt)$/.test(name)) throw new ImportFileError("Please upload an Excel .xlsx file or a .csv file.");
  return parseDelimited(buf.toString("utf8"));
}

/** The same safe reader (size limit, zip-bomb guard, formats) for any one-sheet import, such as equipment lists. */
export const readSheetFile = readStaffFile;
