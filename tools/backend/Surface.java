import org.objectweb.asm.*;
import java.io.IOException;
import java.nio.file.Path;
import java.util.HexFormat;
import java.util.zip.ZipFile;
import static org.objectweb.asm.Opcodes.*;

// ASM reads classes.jar without loading Android classes. Central ships lite
// protobufs, not a FileDescriptorSet. Compare the encoded message info and
// object table in dynamicMethod, numeric field/enum constants and RPC indices.
public final class Surface extends ClassVisitor {
    private final String owner;

    private Surface(String owner) {
        super(ASM9);
        this.owner = owner;
    }

    @Override public FieldVisitor visitField(int access, String name, String desc,
                                              String signature, Object value) {
        if (owner.endsWith("/BuildConfig") && name.matches(".*COMMIT_HASH|ANKI_DESKTOP_VERSION|FSRS_VERSION"))
            System.out.println("pin " + name + " " + value);
        if (owner.startsWith("anki/") && name.matches(".*(_FIELD_NUMBER|_VALUE)") && value != null)
            System.out.println("number " + owner + "." + name + "=" + value);
        return null;
    }

    @Override public MethodVisitor visitMethod(int access, String name, String desc,
                                               String signature, String[] exceptions) {
        String key = owner + "." + name + desc;
        System.out.println("method " + key + " " + access);
        boolean proto = name.equals("dynamicMethod") && owner.startsWith("anki/");
        boolean rpc = owner.equals("anki/backend/GeneratedBackend") && name.endsWith("Raw");
        if (!proto && !rpc) return null;
        return new MethodVisitor(ASM9) {
            final StringBuilder info = new StringBuilder();

            @Override public void visitLdcInsn(Object value) {
                if (value instanceof String s && proto) {
                    info.append(" s:");
                    s.chars().forEach(c -> info.append(HexFormat.of().toHexDigits((char)c)));
                } else if (!(value instanceof String)) info.append(" ").append(value);
            }
            @Override public void visitFieldInsn(int opcode, String type, String field, String desc) {
                if (proto && opcode == GETSTATIC) info.append(" ").append(type).append(".").append(field);
            }
            @Override public void visitInsn(int opcode) {
                if (rpc && opcode >= ICONST_M1 && opcode <= ICONST_5)
                    info.append(" ").append(opcode - ICONST_0);
            }
            @Override public void visitIntInsn(int opcode, int operand) {
                if (rpc) info.append(" ").append(operand);
            }
            @Override public void visitEnd() {
                System.out.println((proto ? "proto " : "rpc ") + key + info);
            }
        };
    }

    public static void main(String[] args) throws IOException {
        for (String path : args) {
            try (var jar = new ZipFile(path)) {
                String module = Path.of(path).getFileName().toString();
                for (var entry : jar.stream().filter(e -> e.getName().endsWith(".class")).toList()) {
                    var reader = new ClassReader(jar.getInputStream(entry));
                    System.out.println("class " + module + " " + reader.getClassName());
                    reader.accept(new Surface(reader.getClassName()), ClassReader.SKIP_DEBUG | ClassReader.SKIP_FRAMES);
                }
            }
        }
    }
}
