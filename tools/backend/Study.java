import anki.scheduler.CardAnswer;
import anki.scheduler.QueuedCards;
import com.google.protobuf.ByteString;
import com.google.protobuf.CodedOutputStream;
import net.ankiweb.rsdroid.Backend;
import net.ankiweb.rsdroid.BackendFactory;
import net.ankiweb.rsdroid.exceptions.BackendInvalidInputException;
import net.ankiweb.rsdroid.testing.RustBackendLoader;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;

import static anki.scheduler.CardAnswer.Rating.AGAIN;
import static anki.scheduler.CardAnswer.Rating.EASY;

// A separate process (and native loader directory) for each distribution.
public final class Study {
    private static int mode = -1;

    // Compile against Central. Encode v1 extensions without loading v1 classes.
    private static QueuedCards fetch(Backend b, int mode, long session) throws Exception {
        if (mode < 0) return b.getQueuedCards(1, false); // P1 binary API, absent field
        var bytes = new java.io.ByteArrayOutputStream();
        var wire = CodedOutputStream.newInstance(bytes);
        wire.writeUInt32(1, 1);
        wire.writeUInt32(1001, mode); // write even zero, unlike a proto3 builder
        if (session != 0) wire.writeUInt64(1002, session);
        wire.flush();
        return QueuedCards.parseFrom(b.getQueuedCardsRaw(bytes.toByteArray()));
    }

    private static void answer(Backend b, QueuedCards.QueuedCard item, long session,
                               boolean again, long at, int taken) throws Exception {
        var states = item.getStates();
        var input = CardAnswer.newBuilder()
            .setCardId(item.getCard().getId())
            .setCurrentState(states.getCurrent())
            .setNewState(again ? states.getAgain() : states.getEasy())
            .setRating(again ? AGAIN : EASY)
            .setAnsweredAtMillis(at).setMillisecondsTaken(taken).build();
        if (session == 0) {
            b.answerCard(input);
            return;
        }
        var bytes = new java.io.ByteArrayOutputStream();
        input.writeTo(bytes);
        var wire = CodedOutputStream.newInstance(bytes);
        wire.writeUInt64(1002, session);
        wire.flush();
        b.answerCardRaw(bytes.toByteArray());
    }

    private interface Request { void run() throws Exception; }

    private static void expectStale(Request request) throws Exception {
        try {
            request.run();
        } catch (BackendInvalidInputException expected) {
            return;
        }
        throw new IllegalStateException("accepted stale request");
    }

    // Exercise transitions separately from the fixed-mode, timed parity traces.
    private static void checkTransitions(Path seed, Path output, Path result) throws Exception {
        var db = Files.copy(seed.resolve("collection.anki2"), output.resolve("transition.anki2"));
        try (var b = BackendFactory.getBackend()) {
            b.openCollection(db.toString());
            if (mode != 1) {
                var other = b.addDeck(b.newDeck().toBuilder().setName("other").build()).getId();
                var before = fetch(b, mode, 0);
                b.setConfigJson("curDeck", ByteString.copyFromUtf8(Long.toString(other)), false);
                var after = fetch(b, mode, 0);
                if (b.getCurrentDeck().getId() != other || before.getCardsCount() != 1
                        || before.getCards(0).getCard().getId() != 101 || after.getCardsCount() != 1
                        || after.getCards(0).getCard().getId() != 101 || after.getNewCount() != 4)
                    throw new IllegalStateException("curDeck unexpectedly replaced stock queue");
            } else {
                long at = System.currentTimeMillis();
                var first = fetch(b, 1, 7).getCards(0);
                answer(b, first, 7, false, at, 700);
                var shown = fetch(b, 1, 7).getCards(0);
                var history = b.getUndoStatus();
                if (first.getCard().getId() != 105 || shown.getCard().getId() != 106
                        || history.getUndo().isEmpty()) throw new IllegalStateException("bad fixture");
                fetch(b, 2, 7);
                expectStale(() -> answer(b, shown, 7, false, at + 1, 701));
                var same = fetch(b, 1, 8).getCards(0);
                if (same.getCard().getId() != 106) throw new IllegalStateException("lost head");
                expectStale(() -> fetch(b, 2, 7));
                expectStale(() -> answer(b, shown, 7, false, at + 1, 701));
                b.getQueuedCards(0, false);
                expectStale(() -> answer(b, same, 8, false, at + 1, 701));
                var preset = b.getQueuedCards(1, false).getCards(0);
                expectStale(() -> fetch(b, 1, 8));
                if (preset.getCard().getId() != 101 || !history.equals(b.getUndoStatus())
                        || b.getCard(106).getReps() != shown.getCard().getReps())
                    throw new IllegalStateException("stale RPC changed card or history");
                answer(b, preset, 0, false, at + 2, 702);
                b.undo();
                b.undo();
                if (b.getCard(105).getReps() != first.getCard().getReps())
                    throw new IllegalStateException("original answer no longer undoable");
            }
            b.closeCollection(false);
            Files.writeString(result, "transition OK mode=" + mode + "\n", java.nio.file.StandardOpenOption.CREATE_NEW);
        }
    }

    private static long seconds() {
        return System.currentTimeMillis() / 1000;
    }

    private static QueuedCards.QueuedCard read(Backend b, List<String> trace, String event) throws Exception {
        var q = fetch(b, mode, mode == 1 ? 1 : 0);
        var item = q.getCardsCount() == 0 ? null : q.getCards(0);
        // Keep every alternative, including the full current state, in wire format.
        String card = item == null ? "" : String.format(Locale.ROOT,
            ",\"id\":%d,\"kind\":\"%s\",\"type\":%d,\"states\":\"%s\"",
            item.getCard().getId(), item.getQueue(), item.getCard().getCtype(),
            HexFormat.of().formatHex(item.getStates().toByteArray()));
        trace.add(String.format(Locale.ROOT,
            "{\"event\":\"%s\",\"counts\":[%d,%d,%d]%s}", event,
            q.getNewCount(), q.getLearningCount(), q.getReviewCount(), card));
        return item;
    }

    private static void seed(Path dir, int mix) throws Exception {
        Files.createDirectories(dir);
        try (var b = BackendFactory.getBackend()) {
            b.openCollection(dir.resolve("collection.anki2").toString());
            String json = b.getDeckConfigLegacy(1).toStringUtf8()
                .replace("\"newMix\":0", "\"newMix\":" + mix);
            b.addOrUpdateDeckConfigLegacy(ByteString.copyFromUtf8(json));
            b.closeCollection(false);
        }
    }

    private static void study(Path seed, Path output, int mix) throws Exception {
        // The engine measures intraday elapsed_secs with its own wall clock.
        // Retry on a fresh copy if a second ticks during this small transaction.
        for (int attempt = 0; attempt < 4; attempt++) {
            Path dir = Files.createDirectories(output.resolve(mix + "-" + attempt));
            Path db = Files.copy(seed.resolve("collection.anki2"), dir.resolve("collection.anki2"));
            var trace = new ArrayList<String>();
            long start;
            try (var b = BackendFactory.getBackend()) {
                b.openCollection(db.toString());
                var day = b.schedTimingToday();
                int actualMix = b.getDeckConfig(1).getConfig().getNewMixValue();
                long remaining = day.getNextDayAt() - seconds();
                System.err.printf(Locale.ROOT,
                    "mix=%d attempt=%d daysElapsed=%d secondsToRollover=%d newMix=%d%n",
                    mix, attempt, day.getDaysElapsed(), remaining, actualMix);
                if (day.getDaysElapsed() != 30 || remaining < 3600 || actualMix != mix)
                    throw new IllegalStateException("unsafe rollover or incorrect preset");
                Thread.sleep(1010 - System.currentTimeMillis() % 1000);
                start = seconds();
                var item = read(b, trace, "start");
                boolean newAgain = false, reviewAgain = false;
                for (int i = 0; item != null; i++) {
                    if (i >= 15) throw new IllegalStateException("queue did not drain");
                    boolean again = switch (item.getQueue()) {
                        case NEW -> !newAgain;
                        case REVIEW -> !reviewAgain;
                        default -> false;
                    };
                    newAgain |= item.getQueue() == QueuedCards.Queue.NEW;
                    reviewAgain |= item.getQueue() == QueuedCards.Queue.REVIEW;
                    answer(b, item, mode == 1 ? 1 : 0, again,
                           (day.getNextDayAt() - 14 * 3600) * 1000 + i * 1500L, 700 + i);
                    item = read(b, trace, again ? "again" : "easy");
                    if (i == 0) {
                        b.undo();
                        read(b, trace, "undo");
                        b.redo();
                        item = read(b, trace, "redo");
                    }
                    if (i == 3) {
                        b.closeCollection(false);
                        b.openCollection(db.toString());
                        item = read(b, trace, "resume");
                    }
                }
                if (!day.equals(b.schedTimingToday()))
                    throw new IllegalStateException("day changed");
                b.closeCollection(false);
            }
            if (seconds() == start) {
                Files.writeString(output.resolve(mix + ".json"),
                    "{\"attempt\":" + attempt + ",\"clock\":" + start +
                    ",\"trace\":[" + String.join(",", trace) + "]}");
                return;
            }
        }
        throw new IllegalStateException("could not keep elapsed_secs stable");
    }

    public static void main(String[] args) throws Exception {
        RustBackendLoader.INSTANCE.setPRINT_DEBUG(true);
        RustBackendLoader.ensureSetup();
        BackendFactory.setDefaultLegacySchema(false);
        if (args.length == 4) {
            mode = Integer.parseInt(args[3]);
            var nativeMethods = Class.forName("net.ankiweb.rsdroid.NativeMethods");
            var instance = nativeMethods.getField("INSTANCE").get(null);
            if (!Integer.valueOf(1).equals(nativeMethods.getMethod("todayReviewsFirstV1").invoke(instance)))
                throw new IllegalStateException("missing v1 JNI capability");
        }
        for (int mix = 0; mix <= 2; mix++) {
            Path dir = Path.of(args[0], Integer.toString(mix));
            if (args.length == 1) seed(dir, mix);
            else {
                study(dir, Path.of(args[1]), mix);
                if (mix == 2) checkTransitions(dir, Path.of(args[1]), Path.of(args[2]));
            }
        }
    }
}
