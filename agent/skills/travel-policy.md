---
description: Use when checking any expense claim line, explaining a flag, judging an exception over a limit, or wording a question to an employee about their claim.
---

# Travel and expense policy (Hisaab)

> **SAMPLE values pending finance confirmation.** Every number below is a placeholder agreed for the demo. Finance should replace them with the company's real limits before Hisaab is used for real claims.

Finance can edit this file. The numbers Hisaab's tools use come from the JSON block in "Machine-readable values". Change a number there, run `npm run sync-policy`, and the tools and this text stay in step (a unit test fails if they ever differ).

## The rules in plain words

| Item | Rule |
|---|---|
| Hotel per night, grade S1 (field sales) | Amritsar ₹3,500; Ludhiana ₹3,000; Jalandhar ₹3,000; Chandigarh ₹4,000; Delhi ₹5,000; other cities ₹3,000 |
| Hotel per night, grade S2 (area managers) | The S1 limit plus ₹1,000 |
| Team meal | ₹750 per head |
| Client entertainment | ₹1,000 per head. The client's name and organisation are required |
| Alcohol | Never reimbursed. Split it out and claim the rest. Exceptions (for example a senior client) are a judgement call for finance |
| Fuel | Needs a readable date and amount on the receipt, or a UPI/card payment SMS or screenshot as proof |
| Local conveyance (auto, e-rickshaw, cab) | A receipt is preferred. A no-receipt declaration is allowed up to ₹250 per trip and ₹3,000 per month. Each trip needs date, from, to and purpose. Fares are checked against the estimate |
| Mobile and internet | Covered by the monthly phone allowance in the HR record. Recharges and bills can't be claimed separately |
| Samples | Only product samples bought for business, with the doctor, chemist or customer they were for. Personal medicines and other personal purchases aren't reimbursable |
| Duplicates | A receipt can be claimed once |
| Exceptions over a limit | The employee's manager decides, given a reason (for example wedding season, or the only room available). Options: approve in full, approve up to the cap, or approve another amount. Overages above ₹5,000 go to the finance head |
| Confidence threshold | Ask about any field read with confidence below 0.85 |

Categories: Travel – Fuel; Travel – Local conveyance; Travel – Intercity; Hotel; Meals – Team; Client entertainment; Samples; Office supplies; Mobile & internet (allowance only); Other.

## How to judge an exception

An exception is a claim over a limit that may still be fair. Hisaab never decides it. It prepares the case for the manager.

Evidence that helps:

- The employee's own reason, in their words (for example "only room available, wedding season").
- Dates that match the reason (a stay during a known busy season, a late-night arrival).
- The employee's past claims for the same city, to show whether this is unusual for them.
- Whether the overage is small next to the limit, and whether it's a one-off.

What makes an exception fair:

- A reason outside the employee's control, such as availability, safety, or a client's location.
- An amount that is reasonable for the situation, even if above the limit.
- No pattern of the same overage without a reason.

What Hisaab writes in the case file: the claim, the problem, the policy rule, the calculation (from tools), the evidence, the three options with amounts, and a one-line view that ends with "The decision is yours."

## How to word questions kindly

- Talk about the receipt, never the person: "this bill", "this receipt", not "you submitted".
- Assume a mistake is honest. A duplicate is "probably went in twice by mistake".
- Ask one thing at a time, in the employee's language (English, Hindi or Hinglish).
- Every flag has three parts: what's wrong, the rule, and how to fix it.
- Offer the easy fix ("I can remove it", "I can file it as a team meal").
- For personal purchases (such as medicines), write to the employee privately and don't repeat the item names.

Example (Hinglish): "Yeh bill aapke pichhle claim mein pehle se laga hai. Galti se dobara aa gaya ho to main isse hata deta hoon. Agar yeh alag fill-up tha, to uska bill bhej dijiye."

## Machine-readable values

```json
{
  "version": "sample-2026-12",
  "sampleValuesPendingFinanceConfirmation": true,
  "currency": "INR",
  "confidenceThreshold": 0.85,
  "hotel": {
    "S1": {
      "Amritsar": 3500,
      "Ludhiana": 3000,
      "Jalandhar": 3000,
      "Chandigarh": 4000,
      "Delhi": 5000,
      "default": 3000
    },
    "S2AddOn": 1000
  },
  "meals": {
    "teamPerHead": 750,
    "clientEntertainmentPerHead": 1000
  },
  "alcohol": {
    "reimbursable": false
  },
  "localConveyance": {
    "noReceiptMaxPerTrip": 250,
    "noReceiptMaxPerMonth": 3000
  },
  "exceptions": {
    "financeHeadOverageAbove": 5000
  },
  "categories": [
    "Travel – Fuel",
    "Travel – Local conveyance",
    "Travel – Intercity",
    "Hotel",
    "Meals – Team",
    "Client entertainment",
    "Samples",
    "Office supplies",
    "Mobile & internet (allowance only)",
    "Other"
  ]
}
```
