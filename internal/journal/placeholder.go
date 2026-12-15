package journal

import "strings"

// Recognize only the complete, local attachment spelling of the old composer.
// The stored body and both machine-readable and Markdown exports stay literal.
func displayBody(body string, names map[string]string) string {
	if !strings.HasPrefix(strings.TrimSpace(body), "![") || len(names) == 0 {
		return body
	}
	allowed := map[string]bool{}
	for uid, name := range names {
		name = strings.TrimSpace(strings.Join(strings.FieldsFunc(name, func(r rune) bool { return r == '\r' || r == '\n' }), " "))
		if dot := strings.LastIndexByte(name, '.'); dot > 0 {
			name = name[:dot]
		}
		label := strings.NewReplacer(`\`, `\\`, "[", `\[`, "]", `\]`).Replace(name)
		allowed["!["+label+"](/file/attachments/"+uid+")"] = true
	}
	for _, line := range strings.Split(body, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if !allowed[line] {
			return body
		}
		delete(allowed, line)
	}
	return ""
}
func (r *record) displayText() string {
	names := map[string]string{}
	for _, file := range r.Files {
		if strings.HasPrefix(file.Mime, "image/") {
			names[file.UID] = file.Name
		}
	}
	return displayBody(r.body, names)
}
