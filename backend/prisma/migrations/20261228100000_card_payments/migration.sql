-- Online card payments (FR-FN-02): a card request has no phone number; it
-- may carry the gateway's payment page, and the simulator's outcome.
ALTER TABLE "mobile_money_requests" ALTER COLUMN "payer_number" DROP NOT NULL;
ALTER TABLE "mobile_money_requests" ADD COLUMN "checkout_url" TEXT;
ALTER TABLE "mobile_money_requests" ADD COLUMN "simulated_outcome" TEXT;
