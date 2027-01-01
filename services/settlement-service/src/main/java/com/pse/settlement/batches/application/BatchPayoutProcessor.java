package com.pse.settlement.batches.application;

import com.pse.settlement.batches.domain.BankPayoutDecision;
import com.pse.settlement.batches.domain.BankPayoutPort;
import com.pse.settlement.batches.domain.BatchStatus;
import com.pse.settlement.batches.domain.SettlementBatch;
import com.pse.settlement.batches.domain.SettlementBatchRepositoryPort;
import com.pse.settlement.ledger.domain.LedgerAccounts;
import com.pse.settlement.ledger.domain.LedgerDirection;
import com.pse.settlement.ledger.domain.LedgerEntry;
import com.pse.settlement.ledger.domain.LedgerJournal;
import com.pse.settlement.ledger.domain.LedgerRepositoryPort;
import com.pse.settlement.shared.domain.ClockPort;
import com.pse.settlement.shared.domain.UuidV7Generator;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class BatchPayoutProcessor {

    private static final Duration PAYOUT_CLAIM_LEASE = Duration.ofMinutes(5);

    private final BankPayoutPort bankPayoutPort;
    private final SettlementBatchRepositoryPort batchRepository;
    private final LedgerRepositoryPort ledgerRepository;
    private final TransactionTemplate transactionTemplate;
    private final ClockPort clock;

    public BatchPayoutProcessor(
            BankPayoutPort bankPayoutPort,
            SettlementBatchRepositoryPort batchRepository,
            LedgerRepositoryPort ledgerRepository,
            TransactionTemplate transactionTemplate,
            ClockPort clock) {
        this.bankPayoutPort = bankPayoutPort;
        this.batchRepository = batchRepository;
        this.ledgerRepository = ledgerRepository;
        this.transactionTemplate = transactionTemplate;
        this.clock = clock;
    }

    public SettlementBatch process(SettlementBatch lockedBatch) {
        Instant claimNow = clock.now();
        UUID claimToken = UuidV7Generator.generate(claimNow.toEpochMilli());
        Boolean claimed = transactionTemplate.execute(status -> batchRepository.claimForPayout(
                lockedBatch.id(), claimToken, claimNow, claimNow.minus(PAYOUT_CLAIM_LEASE)));
        if (!Boolean.TRUE.equals(claimed)) {
            throw new IllegalStateException(
                    "Batch " + lockedBatch.id() + " is already claimed or no longer LOCKED; refusing concurrent disbursement.");
        }

        String idempotencyKey = "payout:" + lockedBatch.id();
        BankPayoutDecision decision = bankPayoutPort.disburse(lockedBatch, idempotencyKey);
        return transactionTemplate.execute(status -> applyDecision(lockedBatch, claimToken, decision));
    }

    private SettlementBatch applyDecision(
            SettlementBatch lockedBatch, UUID claimToken, BankPayoutDecision decision) {
        Instant now = clock.now();
        return switch (decision) {
            case BankPayoutDecision.Paid ignored -> {
                boolean updated = batchRepository.markPaidIfClaimed(lockedBatch.id(), claimToken, now);
                if (!updated) {
                    throw new IllegalStateException(
                            "Batch " + lockedBatch.id() + " claim expired or status changed; refusing double payout posting.");
                }

                String referenceId = lockedBatch.id().toString();
                UUID journalId = UuidV7Generator.generate(now.toEpochMilli());
                LedgerJournal journal = new LedgerJournal(
                        journalId,
                        "BATCH_PAYOUT",
                        referenceId,
                        now,
                        List.of(
                                new LedgerEntry(
                                        UuidV7Generator.generate(now.toEpochMilli()),
                                        journalId,
                                        LedgerAccounts.merchantPayable(lockedBatch.merchantId()),
                                        lockedBatch.currency(),
                                        LedgerDirection.DEBIT,
                                        lockedBatch.totalNetMinor(),
                                        referenceId,
                                        now),
                                new LedgerEntry(
                                        UuidV7Generator.generate(now.toEpochMilli()),
                                        journalId,
                                        LedgerAccounts.SETTLEMENT_OUTFLOW,
                                        lockedBatch.currency(),
                                        LedgerDirection.CREDIT,
                                        lockedBatch.totalNetMinor(),
                                        referenceId,
                                        now)));
                ledgerRepository.insertJournalWithEntries(journal);

                yield new SettlementBatch(
                        lockedBatch.id(),
                        lockedBatch.merchantId(),
                        lockedBatch.currency(),
                        lockedBatch.itemCount(),
                        lockedBatch.totalNetMinor(),
                        BatchStatus.PAID,
                        null,
                        lockedBatch.cutoffAt(),
                        lockedBatch.createdAt(),
                        now);
            }
            case BankPayoutDecision.Rejected rejected -> {
                boolean updated = batchRepository.markRejectedIfClaimed(
                        lockedBatch.id(), claimToken, rejected.failureReason(), now);
                if (!updated) {
                    throw new IllegalStateException(
                            "Batch " + lockedBatch.id() + " claim expired or status changed; refusing rejection update.");
                }
                yield new SettlementBatch(
                        lockedBatch.id(),
                        lockedBatch.merchantId(),
                        lockedBatch.currency(),
                        lockedBatch.itemCount(),
                        lockedBatch.totalNetMinor(),
                        BatchStatus.REJECTED,
                        rejected.failureReason(),
                        lockedBatch.cutoffAt(),
                        lockedBatch.createdAt(),
                        now);
            }
        };
    }
}
