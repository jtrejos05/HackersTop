// Amounts are fixed point with 7 decimals: 1_000_0000000 is 1,000 units.
#![allow(clippy::inconsistent_digit_grouping)]

extern crate std;

use crate::{
    Action, BudgetChange, BudgetTreasury, BudgetTreasuryClient, Compliance, ComplianceSet, Error,
    Expense, ExpenseRecorded, MemberChange, Payment, PaymentExecuted, ProposalExecuted,
    ProposalStatus, Role, MAX_MEMBERS,
};
use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _};
use soroban_sdk::{symbol_short, token, vec, xdr, Address, BytesN, Env, Event, Symbol};

struct Ctx {
    env: Env,
    client: BudgetTreasuryClient<'static>,
    token: token::TokenClient<'static>,
    coordinator: Address,
    approver: Address,
    funder: Address,
    supplier: Address,
}

fn id(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}
fn project(env: &Env) -> BytesN<32> {
    id(env, 1)
}
/// The food line of the Soacha team.
fn food(env: &Env) -> BytesN<32> {
    id(env, 2)
}
/// Funder A (e.g. an international cooperation agency).
fn funder_a(env: &Env) -> BytesN<32> {
    id(env, 3)
}
/// Funder B (e.g. a corporate donor).
fn funder_b(env: &Env) -> BytesN<32> {
    id(env, 4)
}

fn setup() -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let token_addr = sac.address();
    let coordinator = Address::generate(&env);
    let approver = Address::generate(&env);
    let funder = Address::generate(&env);
    let supplier = Address::generate(&env);
    token::StellarAssetClient::new(&env, &token_addr).mint(&funder, &10_000_0000000);
    let contract_id = env.register(
        BudgetTreasury,
        (
            vec![&env, coordinator.clone(), approver.clone()],
            token_addr.clone(),
            symbol_short!("USDC"),
        ),
    );
    let client = BudgetTreasuryClient::new(&env, &contract_id);
    let token = token::TokenClient::new(&env, &token_addr);
    Ctx {
        env,
        client,
        token,
        coordinator,
        approver,
        funder,
        supplier,
    }
}

fn budget(c: &Ctx, source: BytesN<32>, currency: Symbol, amount: i128) -> Action {
    Action::SetBudget(BudgetChange {
        project: project(&c.env),
        line: food(&c.env),
        source,
        chart: symbol_short!("CO_PUC"),
        account: Symbol::new(&c.env, "5135"),
        currency,
        amount,
    })
}

fn expense(c: &Ctx, source: BytesN<32>, amount: i128, receipt: BytesN<32>) -> Action {
    Action::RecordExpense(Expense {
        project: project(&c.env),
        line: food(&c.env),
        source,
        amount,
        chart: symbol_short!("CO_PUC"),
        account: Symbol::new(&c.env, "513595"),
        receipt_hash: receipt,
        payment_ref: id(&c.env, 50),
        payee_ref: id(&c.env, 51),
    })
}

fn pay(c: &Ctx, source: BytesN<32>, amount: i128, receipt: BytesN<32>) -> Action {
    Action::Pay(Payment {
        project: project(&c.env),
        line: food(&c.env),
        source,
        to: c.supplier.clone(),
        amount,
        chart: symbol_short!("CO_PUC"),
        account: Symbol::new(&c.env, "513595"),
        receipt_hash: receipt,
        reference: id(&c.env, 10),
    })
}

/// Approves an action proposed by the coordinator.
fn pass(c: &Ctx, action: &Action) -> u64 {
    let pid = c.client.propose(&c.coordinator, action);
    c.client.approve(&c.approver, &pid);
    pid
}

/// Food line: 700,000 COP from funder A and 200,000 COP from funder B.
fn cop_lines(c: &Ctx) {
    pass(
        c,
        &budget(c, funder_a(&c.env), symbol_short!("COP"), 700_000_0000000),
    );
    pass(
        c,
        &budget(c, funder_b(&c.env), symbol_short!("COP"), 200_000_0000000),
    );
}

/// Food line in USDC from funder A: budget 1,000 and 1,500 of funds.
fn usdc_line(c: &Ctx) {
    pass(
        c,
        &budget(c, funder_a(&c.env), symbol_short!("USDC"), 1_000_0000000),
    );
    c.client.fund(
        &c.funder,
        &project(&c.env),
        &funder_a(&c.env),
        &1_500_0000000,
    );
}

fn add(c: &Ctx, member: &Address, role: Role) {
    pass(
        c,
        &Action::AddMember(MemberChange {
            member: member.clone(),
            role,
        }),
    );
}

// ---- Construction and authorization ----

#[test]
fn constructor_sets_admins_and_no_one_else() {
    let c = setup();
    assert_eq!(c.client.role(&c.coordinator), Some(Role::Admin));
    assert_eq!(c.client.role(&c.approver), Some(Role::Admin));
    assert_eq!(c.client.role(&c.funder), None);
    assert_eq!(c.client.token_symbol(), symbol_short!("USDC"));
}

#[test]
fn each_call_is_authorized_by_the_right_address() {
    let c = setup();
    let pid = c.client.propose(
        &c.coordinator,
        &budget(&c, funder_a(&c.env), symbol_short!("COP"), 1),
    );
    assert_eq!(c.env.auths()[0].0, c.coordinator);
    c.client.approve(&c.approver, &pid);
    assert_eq!(c.env.auths()[0].0, c.approver);
    c.client
        .fund(&c.funder, &project(&c.env), &funder_a(&c.env), &1);
    assert_eq!(c.env.auths()[0].0, c.funder);
    let other = c.client.propose(
        &c.coordinator,
        &budget(&c, funder_b(&c.env), symbol_short!("COP"), 1),
    );
    c.client.reject(&c.approver, &other);
    assert_eq!(c.env.auths()[0].0, c.approver);
}

#[test]
fn self_approval_is_rejected() {
    let c = setup();
    let pid = c.client.propose(
        &c.coordinator,
        &budget(&c, funder_a(&c.env), symbol_short!("COP"), 1),
    );
    assert_eq!(
        c.client.try_approve(&c.coordinator, &pid),
        Err(Ok(Error::SelfApproval))
    );
}

#[test]
fn proposal_cannot_be_approved_twice() {
    let c = setup();
    let pid = pass(&c, &budget(&c, funder_a(&c.env), symbol_short!("COP"), 1));
    assert_eq!(
        c.client.try_approve(&c.approver, &pid),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.client.proposal(&pid).unwrap().status,
        ProposalStatus::Executed
    );
}

// ---- Budgets by line and source ----

#[test]
fn budget_is_kept_per_line_and_source() {
    let c = setup();
    cop_lines(&c);
    let a = c
        .client
        .line(&project(&c.env), &food(&c.env), &funder_a(&c.env))
        .unwrap();
    let b = c
        .client
        .line(&project(&c.env), &food(&c.env), &funder_b(&c.env))
        .unwrap();
    assert_eq!(a.budget, 700_000_0000000);
    assert_eq!(b.budget, 200_000_0000000);
    assert_eq!(a.currency, symbol_short!("COP"));
}

#[test]
fn one_funder_never_pays_for_another() {
    let c = setup();
    cop_lines(&c);
    // Funder B only has 200,000 in the food line.
    assert_eq!(
        c.client.try_propose(
            &c.coordinator,
            &expense(&c, funder_b(&c.env), 300_000_0000000, id(&c.env, 20))
        ),
        Err(Ok(Error::BudgetExceeded))
    );
    pass(
        &c,
        &expense(&c, funder_a(&c.env), 300_000_0000000, id(&c.env, 20)),
    );
    let a = c
        .client
        .line(&project(&c.env), &food(&c.env), &funder_a(&c.env))
        .unwrap();
    let b = c
        .client
        .line(&project(&c.env), &food(&c.env), &funder_b(&c.env))
        .unwrap();
    assert_eq!(a.paid, 300_000_0000000);
    assert_eq!(b.paid, 0);
}

#[test]
fn budget_cannot_drop_below_what_was_spent() {
    let c = setup();
    cop_lines(&c);
    pass(
        &c,
        &expense(&c, funder_a(&c.env), 600_000_0000000, id(&c.env, 21)),
    );
    assert_eq!(
        c.client.try_propose(
            &c.coordinator,
            &budget(&c, funder_a(&c.env), symbol_short!("COP"), 500_000_0000000)
        ),
        Err(Ok(Error::BudgetBelowPaid))
    );
}

// ---- Expenses paid outside the ledger ----

#[test]
fn recording_an_expense_moves_no_funds() {
    let c = setup();
    cop_lines(&c);
    let operator = Address::generate(&c.env);
    add(&c, &operator, Role::Operator);
    let pid = c.client.propose(
        &operator,
        &expense(&c, funder_a(&c.env), 45_000_0000000, id(&c.env, 22)),
    );
    c.client.approve(&c.approver, &pid);
    assert_eq!(c.env.events().all().events().len(), 2);
    assert_eq!(c.token.balance(&c.client.address), 0);
    assert_eq!(c.client.receipt_use(&id(&c.env, 22)), Some(pid));
}

#[test]
fn concurrent_expenses_cannot_exceed_the_line_together() {
    let c = setup();
    cop_lines(&c);
    let p1 = c.client.propose(
        &c.coordinator,
        &expense(&c, funder_b(&c.env), 150_000_0000000, id(&c.env, 23)),
    );
    let p2 = c.client.propose(
        &c.coordinator,
        &expense(&c, funder_b(&c.env), 100_000_0000000, id(&c.env, 24)),
    );
    c.client.approve(&c.approver, &p1);
    assert_eq!(
        c.client.try_approve(&c.approver, &p2),
        Err(Ok(Error::BudgetExceeded))
    );
}

#[test]
fn a_receipt_is_required_and_backs_only_one_operation() {
    let c = setup();
    cop_lines(&c);
    let none = BytesN::from_array(&c.env, &[0u8; 32]);
    assert_eq!(
        c.client
            .try_propose(&c.coordinator, &expense(&c, funder_a(&c.env), 1, none)),
        Err(Ok(Error::ReceiptRequired))
    );
    let receipt = id(&c.env, 25);
    pass(&c, &expense(&c, funder_a(&c.env), 1, receipt.clone()));
    // The same invoice cannot be charged again, to the same or another funder.
    assert_eq!(
        c.client
            .try_propose(&c.coordinator, &expense(&c, funder_b(&c.env), 1, receipt)),
        Err(Ok(Error::ReceiptAlreadyUsed))
    );
}

#[test]
fn an_expense_books_to_the_chart_of_its_line() {
    let c = setup();
    cop_lines(&c);
    let mut wrong = match expense(&c, funder_a(&c.env), 1, id(&c.env, 26)) {
        Action::RecordExpense(x) => x,
        _ => unreachable!(),
    };
    wrong.chart = symbol_short!("IFRS");
    assert_eq!(
        c.client
            .try_propose(&c.coordinator, &Action::RecordExpense(wrong)),
        Err(Ok(Error::ChartMismatch))
    );
    assert_eq!(
        c.client.try_propose(
            &c.coordinator,
            &Action::RecordExpense(Expense {
                project: id(&c.env, 99),
                line: food(&c.env),
                source: funder_a(&c.env),
                amount: 1,
                chart: symbol_short!("CO_PUC"),
                account: Symbol::new(&c.env, "5135"),
                receipt_hash: id(&c.env, 27),
                payment_ref: id(&c.env, 50),
                payee_ref: id(&c.env, 51),
            })
        ),
        Err(Ok(Error::LineNotFound))
    );
}

// ---- Payments on the ledger ----

#[test]
fn fund_moves_tokens_into_the_treasury_by_source() {
    let c = setup();
    let funds = c.client.fund(
        &c.funder,
        &project(&c.env),
        &funder_a(&c.env),
        &1_500_0000000,
    );
    assert_eq!(funds, 1_500_0000000);
    assert_eq!(c.client.funds(&project(&c.env), &funder_b(&c.env)), 0);
    assert_eq!(c.token.balance(&c.client.address), 1_500_0000000);
}

#[test]
fn payment_within_budget_reaches_the_supplier() {
    let c = setup();
    usdc_line(&c);
    pass(&c, &pay(&c, funder_a(&c.env), 300_0000000, id(&c.env, 30)));
    assert_eq!(c.token.balance(&c.supplier), 300_0000000);
    assert_eq!(
        c.client.funds(&project(&c.env), &funder_a(&c.env)),
        1_200_0000000
    );
}

#[test]
fn payment_needs_a_line_in_the_treasury_asset() {
    let c = setup();
    cop_lines(&c);
    c.client.fund(
        &c.funder,
        &project(&c.env),
        &funder_a(&c.env),
        &1_000_0000000,
    );
    assert_eq!(
        c.client.try_propose(
            &c.coordinator,
            &pay(&c, funder_a(&c.env), 1, id(&c.env, 31))
        ),
        Err(Ok(Error::CurrencyMismatch))
    );
}

#[test]
fn payment_cannot_exceed_the_funds_of_its_source() {
    let c = setup();
    pass(
        &c,
        &budget(&c, funder_a(&c.env), symbol_short!("USDC"), 1_000_0000000),
    );
    c.client
        .fund(&c.funder, &project(&c.env), &funder_a(&c.env), &100_0000000);
    assert_eq!(
        c.client.try_propose(
            &c.coordinator,
            &pay(&c, funder_a(&c.env), 200_0000000, id(&c.env, 32))
        ),
        Err(Ok(Error::InsufficientFunds))
    );
}

#[test]
fn invalid_amounts_are_rejected() {
    let c = setup();
    assert_eq!(
        c.client.try_propose(
            &c.coordinator,
            &budget(&c, funder_a(&c.env), symbol_short!("COP"), 0)
        ),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        c.client
            .try_fund(&c.funder, &project(&c.env), &funder_a(&c.env), &-5),
        Err(Ok(Error::InvalidAmount))
    );
}

// ---- Roles and governance ----

#[test]
fn roles_are_enforced() {
    let c = setup();
    cop_lines(&c);
    let operator = Address::generate(&c.env);
    let checker = Address::generate(&c.env);
    add(&c, &operator, Role::Operator);
    add(&c, &checker, Role::Approver);
    // Outsiders cannot propose.
    assert_eq!(
        c.client
            .try_propose(&c.funder, &expense(&c, funder_a(&c.env), 1, id(&c.env, 40))),
        Err(Ok(Error::Unauthorized))
    );
    // Operators propose expenses but cannot approve or set budgets.
    let pid = c
        .client
        .propose(&operator, &expense(&c, funder_a(&c.env), 1, id(&c.env, 41)));
    assert_eq!(
        c.client.try_approve(&operator, &pid),
        Err(Ok(Error::Unauthorized))
    );
    assert_eq!(
        c.client.try_propose(
            &operator,
            &budget(&c, funder_a(&c.env), symbol_short!("COP"), 1)
        ),
        Err(Ok(Error::Unauthorized))
    );
    // Approvers approve expenses but do not propose.
    c.client.approve(&checker, &pid);
    assert_eq!(
        c.client
            .try_propose(&checker, &expense(&c, funder_a(&c.env), 1, id(&c.env, 42))),
        Err(Ok(Error::Unauthorized))
    );
}

#[test]
fn only_an_admin_approves_membership_and_code_changes() {
    let c = setup();
    let checker = Address::generate(&c.env);
    add(&c, &checker, Role::Approver);
    let puppet = Address::generate(&c.env);
    let pid = c.client.propose(
        &c.coordinator,
        &Action::AddMember(MemberChange {
            member: puppet.clone(),
            role: Role::Admin,
        }),
    );
    assert_eq!(
        c.client.try_approve(&checker, &pid),
        Err(Ok(Error::Unauthorized))
    );
    assert_eq!(
        c.client.try_reject(&checker, &pid),
        Err(Ok(Error::Unauthorized))
    );
    let upgrade = c
        .client
        .propose(&c.coordinator, &Action::Upgrade(id(&c.env, 77)));
    assert_eq!(
        c.client.try_approve(&checker, &upgrade),
        Err(Ok(Error::Unauthorized))
    );
}

#[test]
fn quorum_cannot_be_lost_by_removal_or_role_change() {
    let c = setup();
    // Two admins: removing or demoting one would leave nobody to approve,
    // so the proposal is refused before it is stored.
    assert_eq!(
        c.client
            .try_propose(&c.coordinator, &Action::RemoveMember(c.approver.clone())),
        Err(Ok(Error::QuorumLost))
    );
    let demote = Action::AddMember(MemberChange {
        member: c.approver.clone(),
        role: Role::Operator,
    });
    assert_eq!(
        c.client.try_propose(&c.coordinator, &demote),
        Err(Ok(Error::QuorumLost))
    );
    // With a third member able to approve, the change goes through.
    let third = Address::generate(&c.env);
    add(&c, &third, Role::Approver);
    c.client
        .approve(&c.approver, &c.client.propose(&c.coordinator, &demote));
    assert_eq!(c.client.role(&c.approver), Some(Role::Operator));
}

#[test]
fn quorum_is_checked_again_when_a_proposal_is_approved() {
    let c = setup();
    let third = Address::generate(&c.env);
    add(&c, &third, Role::Approver);
    // Each change is valid on its own, but not both together.
    let remove = c
        .client
        .propose(&c.coordinator, &Action::RemoveMember(third.clone()));
    let demote = c.client.propose(
        &c.coordinator,
        &Action::AddMember(MemberChange {
            member: c.approver.clone(),
            role: Role::Operator,
        }),
    );
    c.client.approve(&c.approver, &remove);
    assert_eq!(
        c.client.try_approve(&c.approver, &demote),
        Err(Ok(Error::QuorumLost))
    );
}

#[test]
fn removing_an_unknown_member_is_refused() {
    let c = setup();
    let stranger = Address::generate(&c.env);
    assert_eq!(
        c.client
            .try_propose(&c.coordinator, &Action::RemoveMember(stranger)),
        Err(Ok(Error::NotFound))
    );
}

#[test]
fn membership_is_capped() {
    let c = setup();
    // Two admins from the constructor, then operators up to the cap.
    for _ in 2..MAX_MEMBERS {
        add(&c, &Address::generate(&c.env), Role::Operator);
    }
    assert_eq!(c.client.members().len(), MAX_MEMBERS);
    assert_eq!(
        c.client.try_propose(
            &c.coordinator,
            &Action::AddMember(MemberChange {
                member: Address::generate(&c.env),
                role: Role::Operator,
            }),
        ),
        Err(Ok(Error::TooManyMembers))
    );
}

fn deploy_with_admins(env: &Env, admins: soroban_sdk::Vec<Address>) {
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(env))
        .address();
    env.register(BudgetTreasury, (admins, token, symbol_short!("USDC")));
}

#[test]
#[should_panic(expected = "Error(Contract, #11)")]
fn constructor_needs_two_admins() {
    let env = Env::default();
    deploy_with_admins(&env, vec![&env, Address::generate(&env)]);
}

#[test]
#[should_panic(expected = "Error(Contract, #11)")]
fn constructor_counts_distinct_admins() {
    let env = Env::default();
    let admin = Address::generate(&env);
    deploy_with_admins(&env, vec![&env, admin.clone(), admin]);
}

#[test]
fn rejected_proposal_cannot_be_executed() {
    let c = setup();
    cop_lines(&c);
    let pid = c.client.propose(
        &c.coordinator,
        &expense(&c, funder_a(&c.env), 1, id(&c.env, 43)),
    );
    c.client.reject(&c.approver, &pid);
    assert_eq!(
        c.client.try_approve(&c.approver, &pid),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(c.client.receipt_use(&id(&c.env, 43)), None);
}

// ---- Conformance with docs/proof-of-spend.md, section 5 ----

/// Event name (first topic) and data field names of an emitted event.
fn shape(event: &xdr::ContractEvent) -> (std::string::String, std::vec::Vec<std::string::String>) {
    let xdr::ContractEventBody::V0(body) = &event.body;
    let name = match &body.topics[0] {
        xdr::ScVal::Symbol(s) => s.0.to_utf8_string_lossy(),
        other => panic!("first topic is not a symbol: {other:?}"),
    };
    let fields = match &body.data {
        xdr::ScVal::Map(Some(map)) => map
            .iter()
            .map(|e| match &e.key {
                xdr::ScVal::Symbol(s) => s.0.to_utf8_string_lossy(),
                other => panic!("data key is not a symbol: {other:?}"),
            })
            .collect(),
        other => panic!("data is not a map: {other:?}"),
    };
    (name, fields)
}

/// Asserts the event has the name and data fields the standard lists.
fn assert_shape(event: &xdr::ContractEvent, name: &str, fields: &[&str]) {
    let (got_name, mut got) = shape(event);
    let mut want: std::vec::Vec<std::string::String> = fields.iter().map(|f| (*f).into()).collect();
    got.sort();
    want.sort();
    assert_eq!(got_name, name);
    assert_eq!(got, want, "data fields of {name}");
}

#[test]
fn events_follow_the_standard() {
    let c = setup();
    let addr = c.client.address.clone();

    c.client.fund(
        &c.funder,
        &project(&c.env),
        &funder_a(&c.env),
        &1_500_0000000,
    );
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_shape(
        &events.events()[0],
        "project_funded",
        &["source", "from", "amount", "funds"],
    );

    pass(
        &c,
        &budget(&c, funder_a(&c.env), symbol_short!("USDC"), 1_000_0000000),
    );
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_shape(
        &events.events()[0],
        "budget_set",
        &[
            "line",
            "source",
            "chart",
            "account",
            "currency",
            "budget",
            "proposal_id",
            "proposer",
            "approver",
        ],
    );
    assert_shape(
        &events.events()[1],
        "proposal_executed",
        &["kind", "proposer", "approver"],
    );

    // An expense paid outside the ledger: exact content, in this order.
    let pid = c.client.propose(
        &c.coordinator,
        &expense(&c, funder_a(&c.env), 45_0000000, id(&c.env, 60)),
    );
    c.client.approve(&c.approver, &pid);
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_eq!(
        events,
        [
            ExpenseRecorded {
                project: project(&c.env),
                line: food(&c.env),
                source: funder_a(&c.env),
                proposal_id: pid,
                amount: 45_0000000,
                currency: symbol_short!("USDC"),
                chart: symbol_short!("CO_PUC"),
                account: Symbol::new(&c.env, "513595"),
                receipt_hash: id(&c.env, 60),
                payment_ref: id(&c.env, 50),
                payee_ref: id(&c.env, 51),
                proposer: c.coordinator.clone(),
                approver: c.approver.clone(),
                line_paid: 45_0000000,
                line_budget: 1_000_0000000,
            }
            .to_xdr(&c.env, &addr),
            ProposalExecuted {
                id: pid,
                kind: symbol_short!("expense"),
                proposer: c.coordinator.clone(),
                approver: c.approver.clone(),
            }
            .to_xdr(&c.env, &addr),
        ]
    );
    assert_shape(
        &events.events()[0],
        "expense_recorded",
        &[
            "line",
            "source",
            "proposal_id",
            "amount",
            "currency",
            "chart",
            "account",
            "receipt_hash",
            "payment_ref",
            "payee_ref",
            "proposer",
            "approver",
            "line_paid",
            "line_budget",
        ],
    );

    // A payment on the ledger: exact content, in this order.
    let pid = c.client.propose(
        &c.coordinator,
        &pay(&c, funder_a(&c.env), 300_0000000, id(&c.env, 61)),
    );
    c.client.approve(&c.approver, &pid);
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_eq!(
        events,
        [
            PaymentExecuted {
                project: project(&c.env),
                line: food(&c.env),
                source: funder_a(&c.env),
                proposal_id: pid,
                to: c.supplier.clone(),
                amount: 300_0000000,
                currency: symbol_short!("USDC"),
                chart: symbol_short!("CO_PUC"),
                account: Symbol::new(&c.env, "513595"),
                receipt_hash: id(&c.env, 61),
                reference: id(&c.env, 10),
                proposer: c.coordinator.clone(),
                approver: c.approver.clone(),
                line_paid: 345_0000000,
                line_budget: 1_000_0000000,
                source_funds: 1_200_0000000,
            }
            .to_xdr(&c.env, &addr),
            ProposalExecuted {
                id: pid,
                kind: symbol_short!("pay"),
                proposer: c.coordinator.clone(),
                approver: c.approver.clone(),
            }
            .to_xdr(&c.env, &addr),
        ]
    );
    assert_shape(
        &events.events()[0],
        "payment_executed",
        &[
            "line",
            "source",
            "proposal_id",
            "to",
            "amount",
            "currency",
            "chart",
            "account",
            "receipt_hash",
            "reference",
            "proposer",
            "approver",
            "line_paid",
            "line_budget",
            "source_funds",
        ],
    );
}

#[test]
fn governance_events_follow_the_standard() {
    let c = setup();
    let addr = c.client.address.clone();
    let member = Address::generate(&c.env);

    let pid = c.client.propose(
        &c.coordinator,
        &Action::AddMember(MemberChange {
            member: member.clone(),
            role: Role::Approver,
        }),
    );
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_shape(
        &events.events()[0],
        "proposal_created",
        &["proposer", "kind"],
    );
    c.client.approve(&c.approver, &pid);
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_shape(&events.events()[0], "member_added", &["role"]);

    let pid = c
        .client
        .propose(&c.coordinator, &Action::RemoveMember(member));
    c.client.approve(&c.approver, &pid);
    let events = c.env.events().all().filter_by_contract(&addr);
    let (name, fields) = shape(&events.events()[0]);
    assert_eq!(name, "member_removed");
    assert!(fields.is_empty());

    let pid = c
        .client
        .propose(&c.coordinator, &Action::Upgrade(id(&c.env, 77)));
    c.client.reject(&c.approver, &pid);
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_shape(&events.events()[0], "proposal_rejected", &["rejected_by"]);
}

// ---- Verified donors (KYC/KYB, docs/identity.md) ----

struct Kyc {
    registry: identity_registry::IdentityRegistryClient<'static>,
    verifier: Address,
}

/// An identity registry with one accredited KYC/KYB provider.
fn registry(c: &Ctx) -> Kyc {
    use identity_registry::{Accreditation, VerifierChange};
    let env = &c.env;
    env.ledger().set_timestamp(1_800_000_000);
    let alice = Address::generate(env);
    let bob = Address::generate(env);
    let id = env.register(
        identity_registry::IdentityRegistry,
        (vec![env, alice.clone(), bob.clone()],),
    );
    let registry = identity_registry::IdentityRegistryClient::new(env, &id);
    let verifier = Address::generate(env);
    let pid = registry.propose(
        &alice,
        &identity_registry::Action::AccreditVerifier(VerifierChange {
            verifier: verifier.clone(),
            accreditation: Accreditation {
                kyc: true,
                kyb: true,
                max_level: 2,
                home_domain: soroban_sdk::String::from_str(env, "kyc.example.org"),
            },
        }),
    );
    registry.approve(&bob, &pid);
    Kyc { registry, verifier }
}

fn verify(c: &Ctx, k: &Kyc, who: &Address, kind: identity_registry::IdentityKind, level: u32) {
    k.registry.attest(
        &k.verifier,
        who,
        &identity_registry::Claim {
            kind,
            level,
            subject_ref: id(&c.env, 90),
            evidence_hash: id(&c.env, 91),
            expires_at: c.env.ledger().timestamp() + 365 * 24 * 60 * 60,
        },
    );
}

fn require_kyc(c: &Ctx, k: &Kyc, min_level: u32) -> u64 {
    let pid = c.client.propose(
        &c.coordinator,
        &Action::SetCompliance(Compliance {
            registry: k.registry.address.clone(),
            min_level,
            payees: false,
        }),
    );
    c.client.approve(&c.approver, &pid);
    pid
}

fn fund_once(c: &Ctx, from: &Address) -> Result<i128, Error> {
    match c
        .client
        .try_fund(from, &project(&c.env), &funder_a(&c.env), &100_0000000)
    {
        Ok(Ok(v)) => Ok(v),
        Err(Ok(e)) => Err(e),
        other => panic!("unexpected result {other:?}"),
    }
}

#[test]
fn without_a_policy_anyone_may_fund() {
    let c = setup();
    assert_eq!(c.client.compliance(), None);
    assert!(fund_once(&c, &c.funder).is_ok());
}

#[test]
fn with_a_policy_only_verified_donors_fund() {
    let c = setup();
    let k = registry(&c);
    require_kyc(&c, &k, 1);
    assert_eq!(c.client.compliance().unwrap().registry, k.registry.address);

    assert_eq!(fund_once(&c, &c.funder), Err(Error::DonorNotVerified));
    assert_eq!(c.token.balance(&c.client.address), 0);

    verify(&c, &k, &c.funder, identity_registry::IdentityKind::Kyc, 1);
    assert_eq!(fund_once(&c, &c.funder), Ok(100_0000000));
}

#[test]
fn a_verified_company_funds_through_kyb() {
    let c = setup();
    let k = registry(&c);
    require_kyc(&c, &k, 1);
    verify(&c, &k, &c.funder, identity_registry::IdentityKind::Kyb, 1);
    assert!(fund_once(&c, &c.funder).is_ok());
}

#[test]
fn the_policy_level_is_enforced() {
    let c = setup();
    let k = registry(&c);
    require_kyc(&c, &k, 2);
    verify(&c, &k, &c.funder, identity_registry::IdentityKind::Kyc, 1);
    assert_eq!(fund_once(&c, &c.funder), Err(Error::DonorNotVerified));
    verify(&c, &k, &c.funder, identity_registry::IdentityKind::Kyc, 2);
    assert!(fund_once(&c, &c.funder).is_ok());
}

#[test]
fn revoked_or_expired_donors_cannot_fund() {
    let c = setup();
    let k = registry(&c);
    require_kyc(&c, &k, 1);
    verify(&c, &k, &c.funder, identity_registry::IdentityKind::Kyc, 1);
    assert!(fund_once(&c, &c.funder).is_ok());

    let later = c.env.ledger().timestamp() + 366 * 24 * 60 * 60;
    c.env.ledger().set_timestamp(later);
    assert_eq!(fund_once(&c, &c.funder), Err(Error::DonorNotVerified));

    verify(&c, &k, &c.funder, identity_registry::IdentityKind::Kyc, 1);
    assert!(fund_once(&c, &c.funder).is_ok());
    k.registry.revoke(
        &k.verifier,
        &c.funder,
        &identity_registry::IdentityKind::Kyc,
        &symbol_short!("fraud"),
    );
    assert_eq!(fund_once(&c, &c.funder), Err(Error::DonorNotVerified));
}

#[test]
fn the_policy_is_an_admin_decision_and_can_be_lifted() {
    let c = setup();
    let k = registry(&c);
    let policy = Action::SetCompliance(Compliance {
        registry: k.registry.address.clone(),
        min_level: 1,
        payees: false,
    });
    let operator = Address::generate(&c.env);
    let approver = Address::generate(&c.env);
    add(&c, &operator, Role::Operator);
    add(&c, &approver, Role::Approver);
    assert_eq!(
        c.client.try_propose(&operator, &policy),
        Err(Ok(Error::Unauthorized))
    );
    let pid = c.client.propose(&c.coordinator, &policy);
    assert_eq!(
        c.client.try_approve(&approver, &pid),
        Err(Ok(Error::Unauthorized))
    );
    c.client.approve(&c.approver, &pid);
    assert_eq!(fund_once(&c, &c.funder), Err(Error::DonorNotVerified));

    pass(&c, &Action::ClearCompliance);
    assert_eq!(c.client.compliance(), None);
    assert!(fund_once(&c, &c.funder).is_ok());
}

#[test]
fn an_invalid_policy_is_refused() {
    let c = setup();
    let k = registry(&c);
    for (registry, min_level) in [
        (k.registry.address.clone(), 0),
        (k.registry.address.clone(), 3),
        (c.client.address.clone(), 1),
    ] {
        assert_eq!(
            c.client.try_propose(
                &c.coordinator,
                &Action::SetCompliance(Compliance {
                    registry,
                    min_level,
                    payees: false,
                })
            ),
            Err(Ok(Error::InvalidPolicy))
        );
    }
}

#[test]
fn donors_check_that_the_foundation_is_real() {
    // The foundation's treasury itself is verified as an organisation (KYB),
    // so a donor's wallet can check it before sending anything.
    let c = setup();
    let k = registry(&c);
    assert!(!k
        .registry
        .is_verified(&c.client.address, &identity_registry::IdentityKind::Kyb, &1));
    verify(
        &c,
        &k,
        &c.client.address,
        identity_registry::IdentityKind::Kyb,
        2,
    );
    assert!(k
        .registry
        .is_verified(&c.client.address, &identity_registry::IdentityKind::Kyb, &2));
}

#[test]
fn compliance_events() {
    let c = setup();
    let k = registry(&c);
    let addr = c.client.address.clone();
    let pid = require_kyc(&c, &k, 1);
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_eq!(
        events.events()[0],
        ComplianceSet {
            proposal_id: pid,
            registry: Some(k.registry.address.clone()),
            min_level: 1,
            payees: false,
            proposer: c.coordinator.clone(),
            approver: c.approver.clone(),
        }
        .to_xdr(&c.env, &addr)
    );
    assert_shape(
        &events.events()[1],
        "proposal_executed",
        &["kind", "proposer", "approver"],
    );
    let pid = pass(&c, &Action::ClearCompliance);
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_eq!(
        events.events()[0],
        ComplianceSet {
            proposal_id: pid,
            registry: None,
            min_level: 0,
            payees: false,
            proposer: c.coordinator.clone(),
            approver: c.approver.clone(),
        }
        .to_xdr(&c.env, &addr)
    );
}

#[test]
fn donors_of_a_removed_verifier_cannot_fund() {
    let c = setup();
    let k = registry(&c);
    require_kyc(&c, &k, 1);
    verify(&c, &k, &c.funder, identity_registry::IdentityKind::Kyc, 1);
    assert!(fund_once(&c, &c.funder).is_ok());

    // The registry's council withdraws the provider's accreditation.
    let admins = k.registry.admins();
    let pid = k.registry.propose(
        &admins.get(0).unwrap(),
        &identity_registry::Action::RemoveVerifier(k.verifier.clone()),
    );
    k.registry.approve(&admins.get(1).unwrap(), &pid);

    assert_eq!(fund_once(&c, &c.funder), Err(Error::DonorNotVerified));
}

#[test]
fn verification_belongs_to_one_donor_address() {
    let c = setup();
    let k = registry(&c);
    require_kyc(&c, &k, 1);
    verify(&c, &k, &c.funder, identity_registry::IdentityKind::Kyc, 1);

    let other = Address::generate(&c.env);
    token::StellarAssetClient::new(&c.env, &c.token.address).mint(&other, &1_000_0000000);
    assert_eq!(fund_once(&c, &other), Err(Error::DonorNotVerified));
    assert_eq!(c.token.balance(&other), 1_000_0000000);
    assert!(fund_once(&c, &c.funder).is_ok());
}

#[test]
fn switching_registry_drops_the_old_verifications() {
    let c = setup();
    let old = registry(&c);
    require_kyc(&c, &old, 1);
    verify(&c, &old, &c.funder, identity_registry::IdentityKind::Kyc, 1);
    assert!(fund_once(&c, &c.funder).is_ok());

    let new = registry(&c);
    require_kyc(&c, &new, 1);
    assert_eq!(
        c.client.compliance().unwrap().registry,
        new.registry.address
    );
    assert_eq!(fund_once(&c, &c.funder), Err(Error::DonorNotVerified));

    verify(&c, &new, &c.funder, identity_registry::IdentityKind::Kyc, 1);
    assert!(fund_once(&c, &c.funder).is_ok());
}

#[test]
fn a_rejected_policy_leaves_funding_open() {
    let c = setup();
    let k = registry(&c);
    let pid = c.client.propose(
        &c.coordinator,
        &Action::SetCompliance(Compliance {
            registry: k.registry.address.clone(),
            min_level: 1,
            payees: false,
        }),
    );
    // Pending: not in force yet.
    assert_eq!(c.client.compliance(), None);
    assert!(fund_once(&c, &c.funder).is_ok());

    c.client.reject(&c.approver, &pid);
    assert_eq!(
        c.client.proposal(&pid).unwrap().status,
        ProposalStatus::Rejected
    );
    assert_eq!(c.client.compliance(), None);
    assert!(fund_once(&c, &c.funder).is_ok());
}

#[test]
fn a_policy_keeps_funds_received_before_it() {
    let c = setup();
    assert_eq!(fund_once(&c, &c.funder), Ok(100_0000000));

    let k = registry(&c);
    require_kyc(&c, &k, 1);
    // The deposit of an unverified donor made before the policy stays
    // earmarked for the project; only new deposits are checked.
    assert_eq!(
        c.client.funds(&project(&c.env), &funder_a(&c.env)),
        100_0000000
    );
    assert_eq!(c.token.balance(&c.client.address), 100_0000000);
    assert_eq!(fund_once(&c, &c.funder), Err(Error::DonorNotVerified));
}

// ---- Verified payees ----

/// Requires verified donors and payees at `min_level`.
fn require_verified_payees(c: &Ctx, k: &Kyc, min_level: u32) -> u64 {
    pass(
        c,
        &Action::SetCompliance(Compliance {
            registry: k.registry.address.clone(),
            min_level,
            payees: true,
        }),
    )
}

#[test]
fn with_payees_in_the_policy_only_verified_payees_are_paid() {
    let c = setup();
    usdc_line(&c);
    let k = registry(&c);
    require_verified_payees(&c, &k, 1);

    let payment = pay(&c, funder_a(&c.env), 300_0000000, id(&c.env, 60));
    assert_eq!(
        c.client.try_propose(&c.coordinator, &payment),
        Err(Ok(Error::PayeeNotVerified))
    );

    // The supplier completes KYB with the verifier.
    verify(&c, &k, &c.supplier, identity_registry::IdentityKind::Kyb, 1);
    pass(&c, &payment);
    assert_eq!(c.token.balance(&c.supplier), 300_0000000);
}

#[test]
fn a_donor_only_policy_leaves_payees_unchecked() {
    let c = setup();
    usdc_line(&c);
    let k = registry(&c);
    require_kyc(&c, &k, 1);
    assert!(!c.client.compliance().unwrap().payees);

    pass(&c, &pay(&c, funder_a(&c.env), 300_0000000, id(&c.env, 60)));
    assert_eq!(c.token.balance(&c.supplier), 300_0000000);
}

#[test]
fn a_payee_revoked_before_approval_is_not_paid() {
    let c = setup();
    usdc_line(&c);
    let k = registry(&c);
    require_verified_payees(&c, &k, 1);
    verify(&c, &k, &c.supplier, identity_registry::IdentityKind::Kyb, 1);
    let pid = c.client.propose(
        &c.coordinator,
        &pay(&c, funder_a(&c.env), 300_0000000, id(&c.env, 60)),
    );

    k.registry.revoke(
        &k.verifier,
        &c.supplier,
        &identity_registry::IdentityKind::Kyb,
        &symbol_short!("sanctions"),
    );
    assert_eq!(
        c.client.try_approve(&c.approver, &pid),
        Err(Ok(Error::PayeeNotVerified))
    );
    assert_eq!(
        c.client.proposal(&pid).unwrap().status,
        ProposalStatus::Pending
    );
    assert_eq!(c.token.balance(&c.supplier), 0);
}

#[test]
fn the_payee_level_follows_the_policy() {
    let c = setup();
    usdc_line(&c);
    let k = registry(&c);
    require_verified_payees(&c, &k, 2);
    let payment = pay(&c, funder_a(&c.env), 300_0000000, id(&c.env, 60));

    verify(&c, &k, &c.supplier, identity_registry::IdentityKind::Kyb, 1);
    assert_eq!(
        c.client.try_propose(&c.coordinator, &payment),
        Err(Ok(Error::PayeeNotVerified))
    );
    verify(&c, &k, &c.supplier, identity_registry::IdentityKind::Kyb, 2);
    pass(&c, &payment);
    assert_eq!(c.token.balance(&c.supplier), 300_0000000);
}

#[test]
fn expenses_paid_off_ledger_are_not_payee_checked() {
    // An expense names its payee only by hash (`payee_ref`), so there is no
    // address to look up: the payee policy applies to on-ledger payments.
    let c = setup();
    cop_lines(&c);
    let k = registry(&c);
    require_verified_payees(&c, &k, 1);
    pass(
        &c,
        &expense(&c, funder_a(&c.env), 100_000_0000000, id(&c.env, 61)),
    );
    let line = c
        .client
        .line(&project(&c.env), &food(&c.env), &funder_a(&c.env))
        .unwrap();
    assert_eq!(line.paid, 100_000_0000000);
}

#[test]
fn the_compliance_event_says_whether_payees_are_checked() {
    let c = setup();
    let k = registry(&c);
    let addr = c.client.address.clone();
    let pid = require_verified_payees(&c, &k, 1);
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_eq!(
        events.events()[0],
        ComplianceSet {
            proposal_id: pid,
            registry: Some(k.registry.address.clone()),
            min_level: 1,
            payees: true,
            proposer: c.coordinator.clone(),
            approver: c.approver.clone(),
        }
        .to_xdr(&c.env, &addr)
    );
}
