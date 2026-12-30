package fr.controleparental.child.service

/** Essais bornés du retrait des droits d'administration, rejoués au démarrage si nécessaire. */
object DeviceControlRelease {

    data class Result(
        val released: Boolean,
        val attempts: Int,
        val cancelledForEnrollment: Boolean = false,
    )

    suspend fun run(
        isEnrolled: () -> Boolean,
        relinquish: () -> Unit,
        isReleased: () -> Boolean,
        wait: suspend (Long) -> Unit,
    ): Result {
        if (isReleased()) return Result(released = true, attempts = 0)
        for (attempt in 1..MAX_ATTEMPTS) {
            if (isEnrolled()) return Result(released = false, attempts = attempt - 1, cancelledForEnrollment = true)
            runCatching { relinquish() }
            repeat(POLLS_PER_ATTEMPT) {
                if (isReleased()) return Result(released = true, attempts = attempt)
                wait(POLL_DELAY_MS)
            }
            if (isReleased()) return Result(released = true, attempts = attempt)
            if (attempt < MAX_ATTEMPTS) wait(RETRY_DELAY_MS * attempt)
        }
        return Result(released = isReleased(), attempts = MAX_ATTEMPTS)
    }

    const val MAX_ATTEMPTS = 3
    const val POLLS_PER_ATTEMPT = 15
    const val POLL_DELAY_MS = 200L
    const val RETRY_DELAY_MS = 1_000L
}
