import { AppShell } from "@/components/layout/AppShell";
import { QuickExpenseForm } from "@/components/forms/QuickExpenseForm";
import { requirePermission } from "@/lib/auth/requirePermission";
import { getCurrentUser } from "@/lib/auth/session";
import { listMyQuickExpenses } from "@/lib/expenses/quickExpense";

export const dynamic = "force-dynamic";

export default async function UangKecilPage() {
  await requirePermission("pengeluaran.quick");
  const user = await getCurrentUser();
  const recent = await listMyQuickExpenses(user.id);
  return (
    <AppShell>
      <div className="mx-auto mb-5 max-w-md">
        <h2 className="aj-page-title text-2xl font-bold">Uang Kecil</h2>
        <p className="mt-1 text-sm text-slate-600">Ongkos kirim, parkir, bensin, dan pengeluaran kecil lain di lapangan.</p>
      </div>
      <QuickExpenseForm recent={recent} />
    </AppShell>
  );
}
