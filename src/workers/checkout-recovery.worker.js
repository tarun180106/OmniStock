
const {
    recoverCheckoutSagas
} = require("../services/checkout.service");

async function runCheckoutRecovery() {
    try {
        const recovered = await recoverCheckoutSagas();

        if (recovered > 0) {
            console.log(`Checked ${recovered} unfinished checkout(s)`);
        }
    } catch (error) {
        console.error("Checkout recovery worker error:", error);
    }
}

module.exports = { runCheckoutRecovery };
