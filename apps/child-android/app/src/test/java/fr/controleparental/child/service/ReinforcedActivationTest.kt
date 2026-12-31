package fr.controleparental.child.service

import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class ReinforcedActivationTest {
    @Test fun `seule la première activation oublie une ancienne révocation`() {
        var count = 0
        ReinforcedActivation.onFirstActivation(false) { count++ }
        org.junit.Assert.assertEquals(1, count)
        ReinforcedActivation.onFirstActivation(true) { count++ }
        org.junit.Assert.assertEquals(1, count)
    }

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
