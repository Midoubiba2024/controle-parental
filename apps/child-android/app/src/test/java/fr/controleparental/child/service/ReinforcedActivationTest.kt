package fr.controleparental.child.service

import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class ReinforcedActivationTest {
    @Test fun `activation attend la fin du retrait et ignore un ancien appairage`() = runBlocking {
        var applied = false
        val pending = Unenrollment.exclusive {
            async(start = CoroutineStart.UNDISPATCHED) {
                ReinforcedActivation.whileEnrolled("ancien") { applied = true }
            }.also { assertFalse(it.isCompleted) }
        }
        assertNull(pending.await())
        assertFalse(applied)
    }
}
