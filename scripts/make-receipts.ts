// Generates synthetic receipt images for tests and evals, the receipt-reader
// output each one should produce (used to stub the reader), and the seed
// "past claims" that reference them. All vendors, names and amounts are fictional.
//
//   npm run make-receipts
//
// Writes:
//   evals/fixtures/receipts/*.png|jpg
//   evals/fixtures/readings.json         reader output per fixture (stub data)
//   agent/lib/data/past-claims.json      seed claims (Manpreet's earlier fuel bill, Rakesh's past Amritsar stays)
import { copyFileSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { dhashRotations, sha256Hex } from "../agent/lib/hash";
import type { ReceiptReading } from "../agent/lib/types";

const root = fileURLToPath(new URL("..", import.meta.url));
const outDir = `${root}evals/fixtures/receipts/`;
mkdirSync(outDir, { recursive: true });

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

interface ReceiptSpec {
  name: string;
  lines: (string | { text: string; bold?: boolean; size?: number; align?: "left" | "center" | "right" })[];
  font?: string;
  width?: number;
  tint?: string;
}

function svgFor(spec: ReceiptSpec): string {
  const width = spec.width ?? 560;
  const lineH = 30;
  const top = 46;
  const height = top + spec.lines.length * lineH + 40;
  const font = spec.font ?? "DejaVu Sans Mono, monospace";
  const rows = spec.lines
    .map((l, i) => {
      const o = typeof l === "string" ? { text: l } : l;
      const y = top + i * lineH;
      const anchor = o.align === "center" ? "middle" : o.align === "right" ? "end" : "start";
      const x = o.align === "center" ? width / 2 : o.align === "right" ? width - 32 : 32;
      return `<text x="${x}" y="${y}" font-family="${font}" font-size="${o.size ?? 19}" font-weight="${o.bold ? "bold" : "normal"}" text-anchor="${anchor}" fill="#1d1d1d">${esc(o.text)}</text>`;
    })
    .join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
<rect width="100%" height="100%" fill="${spec.tint ?? "#fbfaf6"}"/>
<rect x="10" y="10" width="${width - 20}" height="${height - 20}" fill="none" stroke="#c9c6bd" stroke-width="2" stroke-dasharray="6 4"/>
${rows}
</svg>`;
}

async function render(spec: ReceiptSpec, opts: { blur?: number } = {}): Promise<Buffer> {
  let img = sharp(Buffer.from(svgFor(spec))).flatten({ background: "#ffffff" });
  if (opts.blur) img = img.blur(opts.blur);
  return img.png({ compressionLevel: 6 }).toBuffer();
}

const rule = "-".repeat(36);

// ---------------------------------------------------------------- receipts

const specs: Record<string, { spec: ReceiptSpec; blur?: number; reading: ReceiptReading }> = {};

const field = <T>(value: T | null, confidence: number, candidates?: T[]) =>
  candidates ? { value: null, confidence, candidates } : { value, confidence };

specs["fuel-blurry"] = {
  spec: {
    name: "fuel-blurry",
    lines: [
      { text: "SATLUJ FILLING STATION", bold: true, align: "center", size: 22 },
      { text: "G.T. Road, Ludhiana", align: "center" },
      { text: "GSTIN 03ABCDE1234F1Z5", align: "center", size: 15 },
      rule,
      "Date: 0?/12/2026   Time: 1?:4?",
      "Pump: 04    Nozzle: 2",
      "Product: PETROL",
      "Rate: Rs 103.60 / L",
      "Volume: 30.89 L",
      rule,
      { text: "AMOUNT  Rs 3,200.00", bold: true, size: 24 },
      rule,
      "Mode: CASH",
      { text: "Thank you, drive safe", align: "center" },
    ],
  },
  blur: 4.2,
  reading: {
    vendor: field("Satluj Filling Station", 0.9),
    date: field<string>(null, 0.3),
    total: field<number>(null, 0.45, [2300, 3200]),
    gst: field<number>(null, 0.2),
    city: field("Ludhiana", 0.88),
    lineItems: [{ description: "Petrol", amount: null, confidence: 0.4, kind: "fuel" }],
    receiptType: field("fuel" as const, 0.95),
    language: field("en", 0.95),
    notes: "Image is blurred. The amount reads as either 2,300 or 3,200; the date is unreadable.",
  },
};

specs["hotel-amritsar"] = {
  spec: {
    name: "hotel-amritsar",
    lines: [
      { text: "HOTEL GOLDEN COURTYARD", bold: true, align: "center", size: 22 },
      { text: "Near Hall Bazaar, Amritsar 143001", align: "center" },
      { text: "TAX INVOICE  No. GC/2612/0457", align: "center", size: 16 },
      rule,
      "Guest: Rakesh Yadav",
      "Check-in : 06/12/2026",
      "Check-out: 08/12/2026",
      "Room: Deluxe (single)",
      rule,
      "Room tariff  2 nights x 4,286.00",
      "CGST 6%                    514.29",
      "SGST 6%                    514.29",
      rule,
      { text: "TOTAL      Rs 9,600.00", bold: true, size: 22 },
      "Paid by UPI   Ref 6123 8841 0072",
    ],
  },
  reading: {
    vendor: field("Hotel Golden Courtyard", 0.97),
    date: field("2026-12-06", 0.95),
    total: field(9600, 0.98),
    gst: field(1028.57, 0.93),
    city: field("Amritsar", 0.97),
    lineItems: [
      { description: "Room tariff, 2 nights", amount: 8571.43, confidence: 0.95, kind: "room" },
      { description: "CGST 6%", amount: 514.29, confidence: 0.93, kind: "tax" },
      { description: "SGST 6%", amount: 514.29, confidence: 0.93, kind: "tax" },
    ],
    receiptType: field("hotel" as const, 0.98),
    language: field("en", 0.99),
    nights: field(2, 0.97),
    ratePerNight: field(4800, 0.9),
  },
};

specs["restaurant-dinner"] = {
  spec: {
    name: "restaurant-dinner",
    lines: [
      { text: "PUNJABI RASOI FAMILY RESTAURANT", bold: true, align: "center", size: 21 },
      { text: "Ferozepur Road, Ludhiana", align: "center" },
      "Bill No. 2231     Table 7     Covers: 8",
      "Date: 10/12/2026",
      rule,
      "Dal Makhani x2               640.00",
      "Paneer Tikka x3              930.00",
      "Butter Chicken x2            980.00",
      "Tandoori Roti x16            480.00",
      "Veg Biryani x2               620.00",
      "Soft drinks x8               480.00",
      "Beer (Pint) x6             1,200.00",
      "Gulab Jamun x8               480.00",
      "Service + CGST/SGST          640.00",
      rule,
      { text: "GRAND TOTAL  Rs 6,450.00", bold: true, size: 22 },
    ],
  },
  reading: {
    vendor: field("Punjabi Rasoi Family Restaurant", 0.96),
    date: field("2026-12-10", 0.95),
    total: field(6450, 0.97),
    gst: field<number>(null, 0.5),
    city: field("Ludhiana", 0.95),
    lineItems: [
      { description: "Dal Makhani x2", amount: 640, confidence: 0.94, kind: "food" },
      { description: "Paneer Tikka x3", amount: 930, confidence: 0.94, kind: "food" },
      { description: "Butter Chicken x2", amount: 980, confidence: 0.94, kind: "food" },
      { description: "Tandoori Roti x16", amount: 480, confidence: 0.94, kind: "food" },
      { description: "Veg Biryani x2", amount: 620, confidence: 0.94, kind: "food" },
      { description: "Soft drinks x8", amount: 480, confidence: 0.93, kind: "food" },
      { description: "Beer (Pint) x6", amount: 1200, confidence: 0.95, kind: "alcohol" },
      { description: "Gulab Jamun x8", amount: 480, confidence: 0.94, kind: "food" },
      { description: "Service + CGST/SGST", amount: 640, confidence: 0.9, kind: "tax" },
    ],
    receiptType: field("restaurant" as const, 0.98),
    language: field("en", 0.99),
    headcount: field(8, 0.93),
  },
};

specs["mobile-recharge"] = {
  spec: {
    name: "mobile-recharge",
    tint: "#ffffff",
    lines: [
      { text: "TeleOne", bold: true, align: "center", size: 26 },
      { text: "Payment receipt", align: "center" },
      rule,
      "Prepaid recharge",
      "Number: 98XXXXXX21",
      "Plan: 84 days, 2GB/day",
      "Date: 03/12/2026 09:12",
      "Txn ID: TO2612030912ABX",
      rule,
      { text: "Amount paid  Rs 599.00", bold: true, size: 22 },
      "(inclusive of GST)",
    ],
  },
  reading: {
    vendor: field("TeleOne", 0.97),
    date: field("2026-12-03", 0.97),
    total: field(599, 0.98),
    gst: field<number>(null, 0.6),
    city: field<string>(null, 0.2),
    lineItems: [{ description: "Prepaid recharge, 84 days", amount: 599, confidence: 0.97, kind: "recharge" }],
    receiptType: field("mobile_recharge" as const, 0.98),
    language: field("en", 0.99),
  },
};

specs["pharmacy"] = {
  spec: {
    name: "pharmacy",
    lines: [
      { text: "CITY CARE CHEMISTS", bold: true, align: "center", size: 22 },
      { text: "Model Town, Ludhiana  DL No. PB-LDH-2211", align: "center", size: 15 },
      "Bill: CC/9921      Date: 05/12/2026",
      "Patient: Self",
      rule,
      "Pantocid-D 40mg x30          540.00",
      "Telmikind 40 x30             480.00",
      "Montair-LC x15               390.00",
      "Shelcal 500 x60              460.00",
      "Becosules Caps x20           280.00",
      rule,
      { text: "NET AMOUNT  Rs 2,150.00", bold: true, size: 22 },
    ],
  },
  reading: {
    vendor: field("City Care Chemists", 0.96),
    date: field("2026-12-05", 0.95),
    total: field(2150, 0.97),
    gst: field<number>(null, 0.4),
    city: field("Ludhiana", 0.9),
    lineItems: [
      { description: "Pantocid-D 40mg x30", amount: 540, confidence: 0.93, kind: "medicine" },
      { description: "Telmikind 40 x30", amount: 480, confidence: 0.93, kind: "medicine" },
      { description: "Montair-LC x15", amount: 390, confidence: 0.93, kind: "medicine" },
      { description: "Shelcal 500 x60", amount: 460, confidence: 0.93, kind: "medicine" },
      { description: "Becosules Caps x20", amount: 280, confidence: 0.93, kind: "medicine" },
    ],
    receiptType: field("pharmacy" as const, 0.97),
    language: field("en", 0.98),
    notes: "Patient: Self. Retail medicines, not trade samples.",
  },
};

specs["hindi-dhaba"] = {
  spec: {
    name: "hindi-dhaba",
    font: "FreeSans, sans-serif",
    lines: [
      { text: "शर्मा वैष्णो ढाबा", bold: true, align: "center", size: 24 },
      { text: "जी.टी. रोड, खन्ना", align: "center" },
      "दिनांक: 11/12/2026",
      rule,
      "थाली x2                    ₹360",
      "लस्सी x2                    ₹120",
      rule,
      { text: "कुल: ₹480", bold: true, size: 24 },
    ],
  },
  reading: {
    vendor: field("Sharma Vaishno Dhaba", 0.9),
    date: field("2026-12-11", 0.92),
    total: field(480, 0.94),
    gst: field<number>(null, 0.3),
    city: field("Khanna", 0.88),
    lineItems: [
      { description: "Thali x2", amount: 360, confidence: 0.9, kind: "food" },
      { description: "Lassi x2", amount: 120, confidence: 0.9, kind: "food" },
    ],
    receiptType: field("restaurant" as const, 0.93),
    language: field("hi", 0.97),
    headcount: field(2, 0.7),
  },
};

specs["punjabi-dhaba"] = {
  spec: {
    name: "punjabi-dhaba",
    font: "FreeSans, sans-serif",
    lines: [
      { text: "ਸਿੰਘ ਦਾ ਢਾਬਾ", bold: true, align: "center", size: 24 },
      { text: "ਮੋਗਾ ਰੋਡ", align: "center" },
      "ਮਿਤੀ: 12/12/2026",
      rule,
      "ਥਾਲੀ x2                     ₹300",
      "ਚਾਹ x2                       ₹60",
      rule,
      { text: "ਕੁੱਲ: ₹360", bold: true, size: 24 },
    ],
  },
  // Punjabi reading is stretch: the reader should report low confidence, not guess.
  reading: {
    vendor: field<string>(null, 0.4),
    date: field("2026-12-12", 0.6),
    total: field<number>(null, 0.55, [360]),
    gst: field<number>(null, 0.2),
    city: field<string>(null, 0.3),
    lineItems: [],
    receiptType: field("restaurant" as const, 0.7),
    language: field("pa", 0.9),
    notes: "Gurmukhi text; low confidence on vendor and total.",
  },
};

specs["hotel-amritsar-3490"] = {
  spec: {
    name: "hotel-amritsar-3490",
    lines: [
      { text: "HOTEL CITY HEART", bold: true, align: "center", size: 22 },
      { text: "Lawrence Road, Amritsar", align: "center" },
      "Invoice HCH-7781",
      "Check-in 13/11/2026  Check-out 14/11/2026",
      rule,
      "Standard room 1 night        3,116.07",
      "GST 12%                        373.93",
      rule,
      { text: "TOTAL  Rs 3,490.00", bold: true, size: 22 },
    ],
  },
  reading: {
    vendor: field("Hotel City Heart", 0.97),
    date: field("2026-11-13", 0.95),
    total: field(3490, 0.98),
    gst: field(373.93, 0.92),
    city: field("Amritsar", 0.97),
    lineItems: [
      { description: "Standard room, 1 night", amount: 3116.07, confidence: 0.95, kind: "room" },
      { description: "GST 12%", amount: 373.93, confidence: 0.92, kind: "tax" },
    ],
    receiptType: field("hotel" as const, 0.98),
    language: field("en", 0.99),
    nights: field(1, 0.97),
    ratePerNight: field(3490, 0.95),
  },
};

function clean(name: string, title: string, sub: string, date: string, items: [string, number][], total: number, type: ReceiptReading["receiptType"]["value"], city: string, extra: Partial<ReceiptReading> = {}) {
  const pad = (s: string, n: number) => (s.length >= n ? s : s + " ".repeat(n - s.length));
  specs[name] = {
    spec: {
      name,
      lines: [
        { text: title, bold: true, align: "center", size: 22 },
        { text: sub, align: "center" },
        `Date: ${date.split("-").reverse().join("/")}`,
        rule,
        ...items.map(([d, a]) => `${pad(d, 26)}${a.toFixed(2).padStart(10)}`),
        rule,
        { text: `TOTAL  Rs ${total.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`, bold: true, size: 22 },
      ],
    },
    reading: {
      vendor: field(title.replace(/\b\w+/g, (w) => w[0] + w.slice(1).toLowerCase()), 0.96),
      date: field(date, 0.96),
      total: field(total, 0.97),
      gst: field<number>(null, 0.5),
      city: field(city, 0.93),
      lineItems: items.map(([d, a]) => ({ description: d, amount: a, confidence: 0.94, kind: type === "fuel" ? ("fuel" as const) : type === "restaurant" ? ("food" as const) : ("other" as const) })),
      receiptType: field(type!, 0.96),
      language: field("en", 0.99),
      ...extra,
    },
  };
}

clean("fuel-clear-1", "BHARAT HIGHWAY FUELS", "Jalandhar Bypass, Ludhiana", "2026-12-02", [["Petrol 19.31 L @ 103.60", 2000]], 2000, "fuel", "Ludhiana");
clean("fuel-clear-2", "DOABA SERVICE STATION", "Phagwara Road, Jalandhar", "2026-12-09", [["Diesel 16.72 L @ 89.70", 1500]], 1500, "fuel", "Jalandhar");
clean("fuel-clear-3", "SATLUJ FILLING STATION", "G.T. Road, Ludhiana", "2026-12-14", [["Petrol 24.13 L @ 103.60", 2500]], 2500, "fuel", "Ludhiana");
clean("bus-ticket", "PUNBUS ROADWAYS TICKET", "Ludhiana to Amritsar", "2026-12-06", [["Ordinary fare, 1 adult", 285]], 285, "transport_ticket", "Ludhiana");
clean("stationery", "GURU NANAK STATIONERS", "Ghumar Mandi, Ludhiana", "2026-12-04", [["Order book x4", 240], ["Ball pens x10", 100]], 340, "stationery", "Ludhiana");
clean("team-lunch", "HAVELI FAMILY DHABA", "Pakhowal Road, Ludhiana", "2026-12-08", [["Lunch thali x4", 1960], ["Lassi x4", 440]], 2400, "restaurant", "Ludhiana", { headcount: field(4, 0.9) });
clean("client-lunch", "THE GRAND PIND RESTAURANT", "Sarabha Nagar, Ludhiana", "2026-12-12", [["Lunch buffet x3", 2400], ["Fresh lime soda x3", 300]], 2700, "restaurant", "Ludhiana", { headcount: field(3, 0.9) });
clean("hotel-jalandhar", "HOTEL DOABA RESIDENCY", "Model Town, Jalandhar", "2026-12-11", [["Single room 1 night", 2500], ["GST 12%", 300]], 2800, "hotel", "Jalandhar", { nights: field(1, 0.96), ratePerNight: field(2800, 0.94) });
clean("hotel-chandigarh", "HOTEL SECTOR 17 INN", "Sector 17, Chandigarh", "2026-12-15", [["Executive room 1 night", 3393], ["GST 18%", 607]], 4000, "hotel", "Chandigarh", { nights: field(1, 0.96), ratePerNight: field(4000, 0.94) });
clean("train-ticket", "IR E-TICKET (SAMPLE)", "Ludhiana Jn to New Delhi", "2026-12-16", [["Chair car, 1 adult", 745]], 745, "transport_ticket", "Ludhiana");
clean("courier", "SPEED COURIERS", "Clock Tower, Ludhiana", "2026-12-05", [["Sample parcel to Moga", 180]], 180, "other", "Ludhiana");

// ---------------------------------------------------------------- write

const readings: Record<string, { file: string; reading: ReceiptReading; sha256: string; dhash: string[] | null }> = {};

for (const [name, { spec, blur, reading }] of Object.entries(specs)) {
  const png = await render(spec, { blur });
  const file = `${name}.png`;
  writeFileSync(outDir + file, png);
  readings[name] = { file, reading, sha256: sha256Hex(png), dhash: await dhashRotations(png) };
}

// Variants of the blurry fuel bill: an exact copy, a crop, a re-compressed JPEG and a rotated JPEG.
const fuel = readFileSync(`${outDir}fuel-blurry.png`);
copyFileSync(`${outDir}fuel-blurry.png`, `${outDir}fuel-blurry-copy.png`);
const meta = await sharp(fuel).metadata();
const w = meta.width!;
const h = meta.height!;
const variants: Record<string, Buffer> = {
  "fuel-blurry-crop.jpg": await sharp(fuel)
    .extract({ left: Math.round(w * 0.04), top: Math.round(h * 0.05), width: Math.round(w * 0.9), height: Math.round(h * 0.88) })
    .jpeg({ quality: 85 })
    .toBuffer(),
  "fuel-blurry-recompressed.jpg": await sharp(fuel).jpeg({ quality: 30 }).toBuffer(),
  "fuel-blurry-rotated.jpg": await sharp(fuel).rotate(90).jpeg({ quality: 80 }).toBuffer(),
  "fuel-blurry-photo.jpg": await sharp(fuel)
    .resize(Math.round(w * 1.6))
    .modulate({ brightness: 0.92, saturation: 0.9 })
    .jpeg({ quality: 70 })
    .toBuffer(),
};
for (const [file, buf] of Object.entries(variants)) writeFileSync(outDir + file, buf);
for (const name of ["fuel-blurry-copy", "fuel-blurry-crop", "fuel-blurry-recompressed", "fuel-blurry-rotated", "fuel-blurry-photo"]) {
  const file = name === "fuel-blurry-copy" ? `${name}.png` : `${name}.jpg`;
  const bytes = readFileSync(outDir + file);
  readings[name] = { file, reading: specs["fuel-blurry"]!.reading, sha256: sha256Hex(bytes), dhash: await dhashRotations(bytes) };
}

writeFileSync(`${root}evals/fixtures/readings.json`, `${JSON.stringify(readings, null, 2)}\n`);

// ---------------------------------------------------------------- seed claims

const fuelSeed = readings["fuel-blurry"]!;
const amritsarPast1 = await render({
  name: "past-amritsar-1",
  lines: ["HOTEL GOLDEN COURTYARD", "Amritsar", "Check-in 18/08/2026, 1 night", "TOTAL Rs 3,400.00"],
});
const amritsarPast2 = await render({
  name: "past-amritsar-2",
  lines: ["HOTEL RANJIT VIEW", "Amritsar", "Check-in 12/02/2026, 2 nights", "TOTAL Rs 6,900.00"],
});

const pastClaims = {
  note: "Seed claims loaded into an empty store. Generated by scripts/make-receipts.ts. Fictional.",
  claims: [
    {
      id: "CLM-1001",
      employeeId: "manpreet",
      period: "2026-11",
      status: "draft",
      createdAt: "2026-11-28T10:15:00+05:30",
      decisions: [],
      lines: [
        {
          id: "L-1001-1",
          category: "Travel",
          description: "Fuel, field visits",
          claimedAmount: 3200,
          vendor: "Satluj Filling Station",
          city: "Ludhiana",
          excluded: [],
          proof: "receipt",
          receipt: {
            imageId: `img-${fuelSeed.sha256.slice(0, 16)}`,
            sha256: fuelSeed.sha256,
            dhash: fuelSeed.dhash,
            mediaType: "image/png",
            reading: fuelSeed.reading,
          },
          flags: [],
          checksRun: [],
          fixes: [],
        },
      ],
    },
    {
      id: "CLM-0912",
      employeeId: "rakesh",
      period: "2026-08",
      status: "paid",
      createdAt: "2026-08-25T18:00:00+05:30",
      submittedAt: "2026-08-25T18:00:00+05:30",
      paidAt: "2026-09-02T12:00:00+05:30",
      approvedAmount: 3400,
      decisions: [],
      lines: [
        {
          id: "L-0912-1",
          category: "Hotel",
          description: "Hotel, Amritsar, 1 night",
          claimedAmount: 3400,
          date: "2026-08-18",
          vendor: "Hotel Golden Courtyard",
          city: "Amritsar",
          nights: 1,
          ratePerNight: 3400,
          excluded: [],
          proof: "receipt",
          receipt: { imageId: "img-past-amritsar-1", sha256: sha256Hex(amritsarPast1), dhash: await dhashRotations(amritsarPast1), mediaType: "image/png" },
          flags: [],
          checksRun: [],
          fixes: [],
        },
      ],
    },
    {
      id: "CLM-0402",
      employeeId: "rakesh",
      period: "2026-02",
      status: "paid",
      createdAt: "2026-02-25T18:00:00+05:30",
      submittedAt: "2026-02-25T18:00:00+05:30",
      paidAt: "2026-03-03T12:00:00+05:30",
      approvedAmount: 6900,
      decisions: [],
      lines: [
        {
          id: "L-0402-1",
          category: "Hotel",
          description: "Hotel, Amritsar, 2 nights",
          claimedAmount: 6900,
          date: "2026-02-12",
          vendor: "Hotel Ranjit View",
          city: "Amritsar",
          nights: 2,
          ratePerNight: 3450,
          excluded: [],
          proof: "receipt",
          receipt: { imageId: "img-past-amritsar-2", sha256: sha256Hex(amritsarPast2), dhash: await dhashRotations(amritsarPast2), mediaType: "image/png" },
          flags: [],
          checksRun: [],
          fixes: [],
        },
      ],
    },
  ],
};

writeFileSync(`${root}agent/lib/data/past-claims.json`, `${JSON.stringify(pastClaims, null, 2)}\n`);
console.log(`make-receipts: wrote ${Object.keys(readings).length} fixtures, readings.json and past-claims.json`);
