import anki.scheduler.CardAnswer;
import anki.scheduler.QueuedCards;
import net.ankiweb.rsdroid.BackendFactory;
import net.ankiweb.rsdroid.exceptions.BackendInvalidInputException;
import net.ankiweb.rsdroid.testing.RustBackendLoader;

import java.nio.file.Files;
import java.nio.file.Path;

// Run only with the v1 JAR. Exercise generated methods without raw wire helpers.
public final class V1Session {
    private interface Request { void run() throws Exception; }

    private static void reject(Request request) throws Exception {
        try {
            request.run();
        } catch (BackendInvalidInputException expected) {
            return;
        }
        throw new IllegalStateException("accepted invalid session");
    }

    public static void main(String[] args) throws Exception {
        RustBackendLoader.ensureSetup();
        BackendFactory.setDefaultLegacySchema(false);
        var db = Files.copy(Path.of(args[0]), Path.of(args[1]));
        try (var b = BackendFactory.getBackend()) {
            b.openCollection(db.toString());
            long session = (1L << 32) + 7;
            reject(() -> b.getQueuedCards(1, false, 1, -1L));
            reject(() -> b.getQueuedCards(1, false, 1, Long.MIN_VALUE));
            var item = b.getQueuedCards(1, false, 1, session).getCards(0);
            if (item.getCard().getId() != 105) throw new IllegalStateException("wrong Today head");
            var answer = CardAnswer.newBuilder()
                .setCardId(105).setRating(CardAnswer.Rating.EASY)
                .setCurrentState(item.getStates().getCurrent())
                .setNewState(item.getStates().getEasy())
                .setAnsweredAtMillis(System.currentTimeMillis()).setMillisecondsTaken(700)
                .setMyamgiSessionV1(session).build();
            if (answer.getMyamgiSessionV1() != session) throw new IllegalStateException("lost high bits");
            reject(() -> b.answerCard(answer.toBuilder().setMyamgiSessionV1(-1L).build()));
            reject(() -> b.answerCard(answer.toBuilder().setMyamgiSessionV1(7L).build()));
            reject(() -> b.getQueuedCards(0, false, 2, -1L));
            reject(() -> b.getQueuedCards(0, false, 2, 7L));
            b.answerCard(answer);
            var history = b.getUndoStatus();
            if (history.getUndo().isEmpty() || b.getCard(105).getReps() != item.getCard().getReps() + 1)
                throw new IllegalStateException("missing answer");
            if (!b.getQueuedCards(0, false, 2, session).equals(QueuedCards.getDefaultInstance()))
                throw new IllegalStateException("nonempty release");
            reject(() -> b.getQueuedCards(1, false, 1, session));
            reject(() -> b.getQueuedCards(1, false, 1, -1L));
            if (!history.equals(b.getUndoStatus())) throw new IllegalStateException("lost history");
            b.undo();
            if (b.getQueuedCards(1, false, 1, Long.MAX_VALUE).getCards(0).getCard().getId() != 105)
                throw new IllegalStateException("undo or Long.MAX_VALUE failed");
            b.getQueuedCards(0, false, 2, Long.MAX_VALUE);
            reject(() -> b.getQueuedCards(1, false, 1, -1L));
            b.closeCollection(false);
            Files.writeString(Path.of(args[2]), "session OK " + session + "\n", java.nio.file.StandardOpenOption.CREATE_NEW);
        }
    }
}
