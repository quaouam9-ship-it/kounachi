-- =============================================================================
-- Lot I : prêts empruntés et accordés.
-- debts (lot E) est étendue plutôt que dupliquée : « je dois » = emprunté,
-- « on me doit » = prêté. Les remboursements reliés (debt_id) et leur
-- resynchronisation existent déjà (sync_debt_repayment) ; on ajoute :
-- - mensualité et jour d'échéance (charges récurrentes connues) ;
-- - compte habituel du prêt ;
-- - reste dû et statut DÉRIVÉS par la base : un remboursement supprimé ou
--   réduit dans l'historique (lot B) fait repasser « soldé » à « en cours ».
-- Les remboursements sont déjà exclus des totaux du mois (vue monthly_flows,
-- lot H) : ce sont des déplacements d'argent, pas de la consommation.
-- =============================================================================

alter table public.debts
  add column monthly_installment numeric(14, 2) check (monthly_installment >= 0),
  add column due_day int check (due_day between 1 and 31),
  add column account_id uuid,
  add constraint debts_account_fk foreign key (account_id, user_id)
    references public.accounts (id, user_id) on delete set null (account_id),
  add column remaining_amount numeric(14, 2) generated always as (greatest(0, amount - paid)) stored,
  add column status text generated always as (
    case when closed_at is not null then 'archived'
         when paid >= amount then 'paid_off'
         else 'active' end) stored;

grant insert (monthly_installment, due_day, account_id) on public.debts to authenticated;
grant update (monthly_installment, due_day, account_id) on public.debts to authenticated;
