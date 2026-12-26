/**
 * Pure calculation, validation, and Zalo settlement export engine for "Quỹ nhóm"
 * (Group Fund & Shared Expense). Completely isolated from personal ledger reports.
 */

import { formatVnd } from '../format/vnd.js';

/**
 * Split an integer VND amount evenly across `memberIds` without losing 1 ₫.
 * First `remainder` members receive `base + 1`.
 */
export function splitAmountEvenly(totalAmount, memberIds = []) {
  const ids = Array.isArray(memberIds) ? memberIds.filter(Boolean) : [];
  const total = Math.max(0, Math.round(Number(totalAmount) || 0));
  if (ids.length === 0) return [];
  const base = Math.floor(total / ids.length);
  const rem = total - base * ids.length;
  return ids.map((memberId, idx) => ({
    memberId,
    amount: idx < rem ? base + 1 : base,
  }));
}

/**
 * Validate and build exact `allocations: [{ memberId, amount, personalNote }]`
 * for either equal or custom per-member expense splits.
 */
export function validateExpenseAllocations({
  totalAmount = 0,
  splitMode = 'equal',
  selectedMemberIds = [],
  customAmounts = {},
  personalNotes = {},
} = {}) {
  const ids = Array.isArray(selectedMemberIds) ? selectedMemberIds.filter(Boolean) : [];
  const total = Math.max(0, Math.round(Number(totalAmount) || 0));
  const mode = splitMode === 'custom' ? 'custom' : 'equal';

  if (ids.length === 0) {
    return {
      valid: false,
      status: 'empty',
      diff: total,
      allocSum: 0,
      totalAmount: total,
      allocations: [],
    };
  }

  if (mode === 'equal') {
    const splits = splitAmountEvenly(total, ids);
    const allocations = splits.map((row) => ({
      memberId: row.memberId,
      amount: row.amount,
      personalNote: String(personalNotes?.[row.memberId] || '').trim(),
    }));
    const valid = total > 0 && allocations.length > 0;
    return {
      valid,
      status: total > 0 ? 'exact' : 'empty',
      diff: 0,
      allocSum: total,
      totalAmount: total,
      allocations,
    };
  }

  const allocations = ids.map((memberId) => ({
    memberId,
    amount: Math.max(0, Math.round(Number(customAmounts?.[memberId]) || 0)),
    personalNote: String(personalNotes?.[memberId] || '').trim(),
  }));
  const allocSum = allocations.reduce((acc, row) => acc + row.amount, 0);
  const diff = total - allocSum;

  let status = 'empty';
  if (total === 0 && allocSum === 0) status = 'empty';
  else if (diff === 0 && total > 0) status = 'exact';
  else if (diff > 0) status = 'under';
  else status = 'over';

  return {
    valid: total > 0 && allocSum === total && allocations.some((a) => a.amount > 0),
    status,
    diff,
    allocSum,
    totalAmount: total,
    allocations,
  };
}

function compareEntriesDesc(a, b) {
  const oa = String(a?.occurredAt || '');
  const ob = String(b?.occurredAt || '');
  if (ob !== oa) return ob.localeCompare(oa);
  return String(b?.createdAt || b?.id || '').localeCompare(String(a?.createdAt || a?.id || ''));
}

/**
 * Compute fund totals, per-member balances & personal ledgers, and annotated history
 * for a single group.
 */
export function computeGroupLedger(group, allEntries = []) {
  const groupId = group?.id || '';
  const rawMembers = Array.isArray(group?.members) ? group.members : [];
  const memberById = new Map();
  const memberStatsMap = new Map();

  const ensureMemberRecord = (memberId, fallbackName = 'Thành viên') => {
    if (memberStatsMap.has(memberId)) return memberStatsMap.get(memberId);
    const existing = memberById.get(memberId) || {
      id: memberId,
      name: fallbackName,
      isArchived: true,
      sortOrder: 9999,
    };
    memberById.set(memberId, existing);
    const rec = {
      member: existing,
      contributed: 0,
      spent: 0,
      balance: 0,
      history: [],
    };
    memberStatsMap.set(memberId, rec);
    return rec;
  };

  for (const m of rawMembers) {
    if (!m || !m.id) continue;
    memberById.set(m.id, m);
    memberStatsMap.set(m.id, {
      member: m,
      contributed: 0,
      spent: 0,
      balance: 0,
      history: [],
    });
  }

  const activeMembers = rawMembers
    .filter((m) => m && !m.isArchived)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  const activeMemberCount = activeMembers.length;

  const entries = (Array.isArray(allEntries) ? allEntries : [])
    .filter((e) => e && e.groupId === groupId)
    .sort(compareEntriesDesc);

  let totalCollected = 0;
  let totalSpent = 0;
  const annotatedEntries = [];

  for (const entry of entries) {
    const amount = Math.max(0, Math.round(Number(entry.amount) || 0));
    if (entry.kind === 'contribution') {
      totalCollected += amount;
      const mRec = ensureMemberRecord(entry.memberId, entry.memberName || 'Thành viên');
      mRec.contributed += amount;
      mRec.history.push({
        entryId: entry.id,
        kind: 'contribution',
        title: entry.title || '',
        personalNote: '',
        amount,
        signedAmount: amount,
        occurredAt: entry.occurredAt || '',
        createdAt: entry.createdAt || '',
      });
      annotatedEntries.push({
        entry,
        isAllMembers: false,
        activeMemberCount,
        participantCount: 1,
        participantNames: [mRec.member.name],
      });
    } else if (entry.kind === 'expense') {
      totalSpent += amount;
      const allocs = Array.isArray(entry.allocations) ? entry.allocations : [];
      const seenParticipantIds = new Set();
      const participantNames = [];

      for (const alloc of allocs) {
        if (!alloc || !alloc.memberId) continue;
        const share = Math.max(0, Math.round(Number(alloc.amount) || 0));
        const mRec = ensureMemberRecord(alloc.memberId);
        mRec.spent += share;
        if (!seenParticipantIds.has(alloc.memberId)) {
          seenParticipantIds.add(alloc.memberId);
          participantNames.push(mRec.member.name);
        }
        mRec.history.push({
          entryId: entry.id,
          kind: 'expense',
          title: entry.title || '',
          personalNote: String(alloc.personalNote || '').trim(),
          amount: share,
          signedAmount: -share,
          totalExpenseAmount: amount,
          occurredAt: entry.occurredAt || '',
          createdAt: entry.createdAt || '',
        });
      }

      const coversAllActive =
        activeMemberCount > 0 &&
        seenParticipantIds.size === activeMemberCount &&
        activeMembers.every((m) => seenParticipantIds.has(m.id));

      annotatedEntries.push({
        entry,
        isAllMembers: coversAllActive,
        activeMemberCount,
        participantCount: seenParticipantIds.size,
        participantNames,
      });
    }
  }

  const allMemberLedgers = Array.from(memberStatsMap.values())
    .map((rec) => {
      rec.balance = rec.contributed - rec.spent;
      rec.history.sort(compareEntriesDesc);
      return rec;
    })
    .filter((rec) => !rec.member.isArchived || rec.contributed > 0 || rec.spent > 0)
    .sort((a, b) => {
      if (Boolean(a.member.isArchived) !== Boolean(b.member.isArchived)) {
        return a.member.isArchived ? 1 : -1;
      }
      return (a.member.sortOrder || 0) - (b.member.sortOrder || 0);
    });

  const negativeMemberCount = allMemberLedgers.filter((rec) => rec.balance < 0).length;

  return {
    totalCollected,
    totalSpent,
    fundBalance: totalCollected - totalSpent,
    activeMembers,
    activeMemberCount,
    memberLedgers: allMemberLedgers,
    memberById,
    negativeMemberCount,
    entries,
    annotatedEntries,
  };
}

/**
 * Format a clean copyable settlement summary tailored for pasting into Zalo / Messenger.
 */
export function formatGroupSettlementText(group, ledger, lang = 'vi', nowDate = new Date()) {
  const name = String(group?.name || (lang === 'vi' ? 'Quỹ nhóm' : 'Group Fund')).trim();
  const dd = String(nowDate.getDate()).padStart(2, '0');
  const mm = String(nowDate.getMonth() + 1).padStart(2, '0');
  const yyyy = nowDate.getFullYear();
  const dateStr = `${dd}/${mm}/${yyyy}`;

  const fmt = (n) => formatVnd(Math.round(Number(n) || 0), lang);
  const fmtSigned = (n) => {
    const val = Math.round(Number(n) || 0);
    if (val > 0) return `+${fmt(val)}`;
    if (val < 0) return `-${fmt(Math.abs(val))}`;
    return fmt(0);
  };

  const lines =
    lang === 'vi'
      ? [
          `📊 TỔNG KẾT QUỸ: ${name}`,
          `📅 Ngày: ${dateStr}`,
          `━━━━━━━━━━━━━━━━━━`,
          `• Tổng thu quỹ: +${fmt(ledger.totalCollected)}`,
          `• Tổng chi nhóm: -${fmt(ledger.totalSpent)}`,
          `• Tồn quỹ hiện tại: ${fmtSigned(ledger.fundBalance)}`,
          ``,
          `👥 CHI TIẾT THÀNH VIÊN (${ledger.memberLedgers.length} người):`,
        ]
      : [
          `📊 GROUP SUMMARY: ${name}`,
          `📅 Date: ${dateStr}`,
          `━━━━━━━━━━━━━━━━━━`,
          `• Total collected: +${fmt(ledger.totalCollected)}`,
          `• Total spent: -${fmt(ledger.totalSpent)}`,
          `• Fund remaining: ${fmtSigned(ledger.fundBalance)}`,
          ``,
          `👥 MEMBER BALANCES (${ledger.memberLedgers.length}):`,
        ];

  ledger.memberLedgers.forEach((rec, idx) => {
    const statusSuffix =
      rec.balance < 0
        ? lang === 'vi'
          ? ` (Cần đóng thêm ${fmt(Math.abs(rec.balance))})`
          : ` (Owes ${fmt(Math.abs(rec.balance))})`
        : '';
    const breakdown =
      lang === 'vi'
        ? `Đóng: ${fmt(rec.contributed)} • Tiêu: ${fmt(rec.spent)}`
        : `Paid: ${fmt(rec.contributed)} • Spent: ${fmt(rec.spent)}`;
    const leftTag = rec.member.isArchived ? (lang === 'vi' ? ' [Đã rời]' : ' [Left]') : '';
    lines.push(`${idx + 1}. ${rec.member.name}${leftTag}: ${fmtSigned(rec.balance)}${statusSuffix}`);
    lines.push(`   ${breakdown}`);
  });

  if (ledger.memberLedgers.length === 0) {
    lines.push(lang === 'vi' ? 'Chưa có thành viên nào.' : 'No members yet.');
  }

  return lines.join('\n');
}
