# -*- coding: utf-8 -*-
import pathlib
w = pathlib.Path(r'C:\Users\ZhangXu\Documents\deepseek-harness\default-workspace\b2_20261229_pm\18725\variants')

# 2 no press lock
p = w / 'neg_no_press_lock/workspace/src/core/batches.cjs'
s = p.read_text(encoding='utf-8')
start = s.index("    const busy = doc.batches.find((b) => b.id !== batch.id")
end = s.index("    batch.work.startedAtMs = nowMs;", start)
s2 = s[:start] + s[end:]
assert s2 != s
p.write_text(s2, encoding='utf-8')

# 3 rush on pre-discount subtotal
p = w / 'neg_rush_on_subtotal/workspace/src/core/pricing.cjs'
s = p.read_text(encoding='utf-8')
old = 'const rushCents = window.eligible ? pctHalfUp(afterDiscountCents, RULES.rushRateBps) : RULES.lateFeeCents;'
new = 'const rushCents = window.eligible ? pctHalfUp(subtotalCents, RULES.rushRateBps) : RULES.lateFeeCents;'
assert old in s
p.write_text(s.replace(old, new), encoding='utf-8')
print('negatives written')