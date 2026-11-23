/**
 * Fictional demo data for "Demo Frozen Foods" (§17.7). Phone numbers are clearly fake
 * (+91 90000 000xx). Demo credentials live only here and are refused in production.
 */
import { gstinCheckChar, stateName } from "@tally/core";
import {
  approveOrder,
  claimPayment,
  createCustomer,
  createItem,
  createPriceList,
  createUser,
  placeCustomerOrder,
  recordReceipt,
  recordRegistration,
  setFulfilment,
  setListPrices,
  updateSettings,
  upsertCategory,
  type Actor,
  type AppContext,
  type CustomerDoc,
  type ItemDoc,
} from "@tally/api";

export const DEMO_USERS = [
  { username: "owner", name: "Asha (Owner)", role: "owner", password: "demo-owner-pass" },
  { username: "manager", name: "Vikram (Manager)", role: "manager", password: "demo-manager-pass" },
  { username: "desk", name: "Neha (Order desk)", role: "staff", password: "demo-desk-pass" },
  { username: "ravi", name: "Ravi (Salesman)", role: "salesman", password: "demo-salesman-pass" },
] as const;

/** A syntactically valid GSTIN for a fictional PAN (check digit computed). */
export function fictionalGstin(stateCode: string, pan: string): string {
  const base = `${stateCode}${pan}1Z`;
  return base + gstinCheckChar(base);
}

export const DEMO_COMPANY = "Demo Frozen Foods";

const ITEMS = [
  {
    key: "punjabi",
    tallyName: "Kulfi_Punjabi_60ml",
    displayName: "Punjabi Kulfi 60 ml",
    cat: "Kulfi",
    unit: "pcs",
    price: 2500,
    gst: 500,
    hsn: "2105",
    packSize: 24,
    packLabel: "peti",
    aliases: ["kulfi", "punjabi kulfi"],
  },
  {
    key: "malai",
    tallyName: "Kulfi_Malai_60ml",
    displayName: "Malai Kulfi 60 ml",
    cat: "Kulfi",
    unit: "pcs",
    price: 2600,
    gst: 500,
    hsn: "2105",
    packSize: 24,
    packLabel: "peti",
    aliases: ["malai kulfi"],
  },
  {
    key: "mango",
    tallyName: "Kulfi_Mango_60ml",
    displayName: "Mango Kulfi 60 ml",
    cat: "Kulfi",
    unit: "pcs",
    price: 2800,
    gst: 500,
    hsn: "2105",
    packSize: 24,
    packLabel: "peti",
    aliases: ["mango kulfi"],
  },
  {
    key: "pista",
    tallyName: "Kulfi_Pista_60ml",
    displayName: "Pista Kulfi 60 ml",
    cat: "Kulfi",
    unit: "pcs",
    price: 3000,
    gst: 500,
    hsn: "2105",
    packSize: 24,
    packLabel: "peti",
    aliases: ["pista kulfi"],
    outOfStock: true,
  },
  {
    key: "vanilla",
    tallyName: "Vanilla_750ml_Combo",
    displayName: "Vanilla Ice Cream 750 ml (pack of 2)",
    cat: "Ice cream",
    unit: "pcs",
    price: 15000,
    gst: 500,
    hsn: "2105",
    aliases: ["vanilla"],
  },
  {
    key: "choco",
    tallyName: "Chocolate_750ml_Combo",
    displayName: "Chocolate Ice Cream 750 ml (pack of 2)",
    cat: "Ice cream",
    unit: "pcs",
    price: 16000,
    gst: 500,
    hsn: "2105",
    aliases: ["chocolate", "choco"],
  },
  {
    key: "tub",
    tallyName: "Vanilla_4L_Tub",
    displayName: "Vanilla Ice Cream 4 L tub",
    cat: "Ice cream",
    unit: "pcs",
    price: 52000,
    gst: 500,
    hsn: "2105",
    aliases: ["vanilla tub", "tub"],
  },
  {
    key: "cone",
    tallyName: "Cone_Chocolate",
    displayName: "Chocolate Cone",
    cat: "Ice cream",
    unit: "pcs",
    price: 2000,
    gst: 1800,
    hsn: "2105",
    packSize: 30,
    packLabel: "box",
    aliases: ["choco cone", "cone"],
    moq: 10,
    step: 10,
  },
  {
    key: "fries",
    tallyName: "FrenchFries_2.5Kg",
    displayName: "French Fries 2.5 kg",
    cat: "Frozen snacks",
    unit: "PKT",
    price: 28500,
    gst: 500,
    hsn: "2004",
    aliases: ["fries", "french fries", "chips"],
  },
  {
    key: "nuggets",
    tallyName: "ChickenNuggets_1Kg",
    displayName: "Chicken Nuggets 1 kg",
    cat: "Frozen snacks",
    unit: "PKT",
    price: 32000,
    gst: 500,
    hsn: "1602",
    aliases: ["nuggets"],
  },
  {
    key: "tikki",
    tallyName: "AlooTikki_1Kg",
    displayName: "Aloo Tikki 1 kg",
    cat: "Frozen snacks",
    unit: "PKT",
    price: 18000,
    gst: 500,
    hsn: "2004",
    packSize: 10,
    packLabel: "carton",
    aliases: ["tikki", "aloo tikki"],
  },
  {
    key: "peas",
    tallyName: "GreenPeas_1Kg",
    displayName: "Green Peas 1 kg",
    cat: "Frozen snacks",
    unit: "PKT",
    price: 11000,
    gst: 500,
    hsn: "0710",
    aliases: ["matar", "peas"],
  },
] as const;

/**
 * Every name the fake Tally must know so demo vouchers import cleanly. With the seeded
 * customers it also carries the Sundry Debtors details for "Import from Tally": mostly the
 * same as the app, plus a few differences worth showing (a pincode, a changed HSN, two new
 * items, two new parties).
 */
export function demoTallyMasters(customerLedgers: string[], customers: CustomerDoc[] = []) {
  const ledgerOf = (c: CustomerDoc) =>
    c.tallyLedgerName === "Corner Kirana Stores" ? "Corner Kirana" : c.tallyLedgerName;
  const debtors = [
    ...customers.map((c) => ({
      name: ledgerOf(c),
      gstin: c.gstin,
      state: stateName(c.stateCode),
      address: c.address ? [c.address] : [],
      pincode: c.tallyLedgerName === "Sunrise Bakery" ? "411001" : undefined,
    })),
    {
      name: "Kaveri Restaurant",
      gstin: fictionalGstin("27", "AAFCK7777G"),
      state: "Maharashtra",
      address: ["Aundh, Pune"],
      mobile: "90000 00021",
    },
    { name: "Shree Sai Caterers", state: "Maharashtra", address: ["Wakad, Pune"] },
  ];
  return {
    company: DEMO_COMPANY,
    ledgers: [
      "Sales",
      "CGST",
      "SGST",
      "IGST",
      "Round Off",
      "Cash",
      "HDFC Bank",
      ...customerLedgers,
    ],
    stockItems: [
      ...ITEMS.map((i) => ({
        name: i.tallyName,
        baseUnits: i.unit,
        group: i.cat,
        // Tally has the full 8-digit HSN for peas; the app still has 4 digits.
        hsn: i.key === "peas" ? "07102100" : i.hsn,
        gstRateBp: i.gst,
      })),
      {
        name: "Kulfi_KesarPista_60ml",
        baseUnits: "pcs",
        group: "Kulfi",
        hsn: "2105",
        gstRateBp: 500,
      },
      {
        name: "VegBurgerPatty_1Kg",
        baseUnits: "PKT",
        group: "Frozen snacks",
        hsn: "2106",
        gstRateBp: 1800,
      },
    ],
    debtors: customers.length ? debtors : undefined,
    units: ["pcs", "PKT"],
    voucherTypes: ["Sales", "Receipt"],
  };
}

export interface DemoSeed {
  customers: Record<string, CustomerDoc>;
  items: Record<string, ItemDoc>;
  ledgerNames: string[];
}

export async function seedDemo(ctx: AppContext): Promise<DemoSeed> {
  if (ctx.config.isProduction)
    throw new Error("Demo data and demo credentials are refused in production.");
  const system: Actor = { kind: "system", id: "seed-demo", name: "Demo seed" };
  await updateSettings(ctx, system, {
    business: {
      name: DEMO_COMPANY,
      initials: "DF",
      whatsappNumber: "+919000000099",
      phone: "+91 90000 00099",
      address: "Unit 4, Demo Industrial Estate, Pune 411001",
      gstin: fictionalGstin("27", "AABCD1234E"),
      stateCode: "27",
      minOrderValuePaise: 50000,
      cutoffNote: "Orders before 4 pm are delivered the next morning.",
    },
    invoicing: { invoicePrefix: "DF", receiptPrefix: "RC", signatoryName: "Asha Rao" },
    collections: {
      upiVpa: "demofrozenfoods@okaxis",
      upiPayeeName: DEMO_COMPANY,
      defaultCreditDays: 15,
      reminders: { enabled: true },
    },
    accounting: {
      company: DEMO_COMPANY,
      ledgers: { upi: "HDFC Bank", cheque: "HDFC Bank", bankTransfer: "HDFC Bank" },
    },
    whatsapp: {
      staffAlertNumbers: ["+919000000098"],
      // In the demo the simulator accepts these names; in production they must be approved by Meta.
      templates: Object.fromEntries(
        [
          "order_received",
          "order_approved",
          "order_changed",
          "order_rejected",
          "invoice_ready",
          "payment_reminder",
          "payment_received",
          "staff_alert",
        ].map((k) => [k, { name: k, language: "en" }]),
      ),
    },
  });
  const users: Record<string, string> = {};
  for (const u of DEMO_USERS) {
    const doc = await createUser(ctx, system, { ...u, role: u.role }, { logN: 14 });
    users[u.username] = doc._id;
  }
  const cats: Record<string, string> = {};
  for (const [i, name] of ["Kulfi", "Ice cream", "Frozen snacks"].entries()) {
    cats[name] = (await upsertCategory(ctx, system, null, { name, sortOrder: i }))._id;
  }
  const items: Record<string, ItemDoc> = {};
  for (const [i, it] of ITEMS.entries()) {
    items[it.key] = await createItem(ctx, system, {
      tallyName: it.tallyName,
      displayName: it.displayName,
      categoryId: cats[it.cat],
      aliases: [...it.aliases],
      hsn: it.hsn,
      gstRateBp: it.gst,
      unit: it.unit,
      packSize: "packSize" in it ? it.packSize : undefined,
      packLabel: "packLabel" in it ? it.packLabel : undefined,
      moq: "moq" in it ? it.moq : 1,
      step: "step" in it ? it.step : 1,
      basePricePaise: it.price,
      active: true,
      outOfStock: "outOfStock" in it ? it.outOfStock : false,
      sortOrder: i,
    });
  }
  const horeca = await createPriceList(ctx, system, "HoReCa");
  await setListPrices(ctx, system, horeca._id, {
    [items.tub!._id]: 49000,
    [items.fries!._id]: 27000,
    [items.nuggets!._id]: 30500,
  });
  const base = { creditHold: false, openingBalancePaise: 0, optedOut: false, active: true };
  const customers: Record<string, CustomerDoc> = {
    sunrise: await createCustomer(ctx, system, {
      ...base,
      displayName: "Sunrise Bakery",
      tallyLedgerName: "Sunrise Bakery",
      phones: ["+919000000001"],
      gstin: fictionalGstin("27", "AAFCS1111A"),
      address: "12 MG Road, Pune",
      creditDays: 15,
    }),
    annapurna: await createCustomer(ctx, system, {
      ...base,
      displayName: "Annapurna Sweets",
      tallyLedgerName: "Annapurna Sweets & Snacks",
      phones: ["+919000000002", "+919000000012"],
      gstin: fictionalGstin("27", "AAFCA2222B"),
      address: "Shop 3, FC Road, Pune",
      priceListId: horeca._id,
      creditDays: 21,
    }),
    mysore: await createCustomer(ctx, system, {
      ...base,
      displayName: "Mysore Cafe",
      tallyLedgerName: "Mysore Cafe",
      phones: ["+919000000003"],
      gstin: fictionalGstin("29", "AAFCM3333C"),
      address: "Sayyaji Rao Road, Mysuru",
      priceListId: horeca._id,
      creditDays: 30,
    }),
    corner: await createCustomer(ctx, system, {
      ...base,
      displayName: "Corner Kirana",
      // Deliberately mistyped: Tally has "Corner Kirana". The demo's failed sync shows the
      // hint; fix the name on the customer and press Retry.
      tallyLedgerName: "Corner Kirana Stores",
      phones: ["+919000000004"],
      stateCode: "27",
      salesmanId: users.ravi,
      creditDays: 7,
      creditHold: true,
      openingBalancePaise: 125000,
      address: "Near bus stand, Hadapsar",
    }),
    greenleaf: await createCustomer(ctx, system, {
      ...base,
      displayName: "Hotel Green Leaf",
      tallyLedgerName: "Hotel Green Leaf",
      phones: ["+919000000005"],
      gstin: fictionalGstin("27", "AAFCG5555E"),
      priceListId: horeca._id,
      salesmanId: users.ravi,
      creditDays: 15,
      address: "Baner, Pune",
    }),
    gupta: await createCustomer(ctx, system, {
      ...base,
      displayName: "Gupta General Store",
      tallyLedgerName: "Gupta General Store",
      phones: ["+919000000006"],
      stateCode: "27",
      creditDays: 7,
      address: "Kothrud, Pune",
    }),
  };

  // A little history so the dashboard, collections and "usual items" have something to show.
  const desk: Actor = { kind: "staff", id: users.desk!, name: "Neha (Order desk)", role: "staff" };
  const days = (n: number) => ({
    ...ctx,
    clock: { now: () => new Date(ctx.clock.now().getTime() - n * 86_400_000) },
  });
  const history: Array<
    [string, number, Array<[string, number]>, "delivered" | "approved" | "placed"]
  > = [
    [
      "greenleaf",
      80,
      [
        ["tub", 3],
        ["nuggets", 6],
      ],
      "delivered",
    ],
    [
      "gupta",
      50,
      [
        ["cone", 60],
        ["peas", 10],
      ],
      "delivered",
    ],
    [
      "sunrise",
      9,
      [
        ["punjabi", 48],
        ["vanilla", 4],
      ],
      "delivered",
    ],
    [
      "annapurna",
      8,
      [
        ["tub", 2],
        ["fries", 3],
      ],
      "delivered",
    ],
    [
      "mysore",
      6,
      [
        ["malai", 24],
        ["choco", 6],
      ],
      "delivered",
    ],
    [
      "sunrise",
      4,
      [
        ["punjabi", 24],
        ["mango", 24],
      ],
      "delivered",
    ],
    [
      "greenleaf",
      3,
      [
        ["nuggets", 4],
        ["tikki", 10],
      ],
      "approved",
    ],
    [
      "gupta",
      1,
      [
        ["peas", 5],
        ["cone", 30],
      ],
      "approved",
    ],
    [
      "annapurna",
      0,
      [
        ["punjabi", 48],
        ["fries", 2],
      ],
      "placed",
    ],
  ];
  for (const [ck, ago, lines, state] of history) {
    const c = days(ago);
    const { order } = await placeCustomerOrder(c, customers[ck]!, {
      lines: lines.map(([k, qty]) => ({ itemId: items[k]!._id, qty })),
      source: "web",
      contactPhone: customers[ck]!.phones[0],
    });
    if (state === "placed") continue;
    await approveOrder(c, desk, order._id);
    if (state === "delivered") {
      await setFulfilment(c, desk, order._id, "dispatched");
      await setFulfilment(c, desk, order._id, "delivered");
    }
  }
  await recordReceipt(days(5), desk, {
    customerId: customers.sunrise!._id,
    amountPaise: 150000,
    mode: "upi",
    reference: "DEMO412345678901",
  });
  await recordReceipt(days(2), desk, {
    customerId: customers.mysore!._id,
    amountPaise: 100000,
    mode: "bank_transfer",
    reference: "NEFT DEMO77",
  });

  // An unclear voucher: the bridge lost its answer and the automatic checks gave up.
  const unclear = await placeCustomerOrder(days(1), customers.annapurna!, {
    lines: [{ itemId: items.malai!._id, qty: 24 }],
    source: "whatsapp",
    contactPhone: customers.annapurna!.phones[0],
  });
  const approved = await approveOrder(days(1), desk, unclear.order._id);
  if (approved.sync?.jobId) {
    const hint =
      "Automatic checks failed several times. Check Tally's Day Book for this voucher number, then choose Mark as synced or Re-send.";
    await ctx.col.syncJobs.updateOne(
      { _id: approved.sync.jobId },
      {
        $set: {
          state: "unknown",
          verifyBeforePost: true,
          checkFailures: 5,
          manualOnly: true,
          hint,
          attempts: 1,
          updatedAt: ctx.clock.now(),
        },
        $push: {
          log: {
            at: ctx.clock.now(),
            outcome: "check_failed",
            summary:
              "Sent to Tally, but no clear answer; Tally didn't answer the existence check 5 times.",
          },
        },
      },
    );
    await ctx.col.orders.updateOne(
      { _id: unclear.order._id },
      { $set: { "sync.state": "unknown", "sync.hint": hint, "sync.updatedAt": ctx.clock.now() } },
    );
  }

  // Corner Kirana (Tally ledger mistyped above): this voucher fails in Tally with a hint.
  const corner = await placeCustomerOrder(ctx, customers.corner!, {
    lines: [
      { itemId: items.cone!._id, qty: 40 },
      { itemId: items.tikki!._id, qty: 6 },
    ],
    source: "web",
    contactPhone: customers.corner!.phones[0],
  });
  await approveOrder(ctx, desk, corner.order._id);

  // A customer says they paid by UPI; staff confirm or reject it.
  await claimPayment(days(1), customers.annapurna!, {
    amountPaise: 120000,
    utr: "DEMO240611223344",
  });

  // An unknown number wrote on WhatsApp.
  await recordRegistration(
    ctx,
    "+919000000088",
    "Shree Ganesh Dairy",
    "Namaste, I run a dairy shop in Wakad. Can I order kulfi from you?",
  );

  return {
    customers,
    items,
    // Names as they are in (fake) Tally: Corner Kirana's ledger there is spelled correctly.
    ledgerNames: Object.values(customers).map((c) =>
      c.tallyLedgerName === "Corner Kirana Stores" ? "Corner Kirana" : c.tallyLedgerName,
    ),
  };
}
