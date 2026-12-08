import { useState } from "react";
import {
  Document,
  Image,
  Link,
  Page,
  StyleSheet,
  Text,
  View,
  pdf,
} from "@react-pdf/renderer";
import type { News, QuizQuestion } from "../../shared/types.ts";

export type ExportableNews = News;

type PreparedNews = ExportableNews & {
  pdfImage: string | null;
};

const colors = {
  background: "#002838",
  surface: "#001D38",
  accent: "#00DC7C",
  text: "#FFFFFF",
  tagBorder: "#E1FF9A",
};

const styles = StyleSheet.create({
  page: {
    padding: 30,
    backgroundColor: colors.background,
    fontFamily: "Helvetica",
    color: colors.text,
  },

  card: {
    flex: 1,
    flexDirection: "row",
    padding: 28,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 20,
    backgroundColor: colors.surface,
  },

  content: {
    width: "66%",
    paddingRight: 32,
  },

  media: {
    width: "34%",
    height: 330,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: colors.surface,
  },

  image: {
    width: "100%",
    height: "100%",
    objectFit: "cover",
  },

  date: {
    marginBottom: 12,
    fontSize: 10,
    lineHeight: 1.4,
  },

  title: {
    marginBottom: 12,
    color: colors.accent,
    fontFamily: "Helvetica-Bold",
    fontSize: 24,
    lineHeight: 1.15,
  },

  subtitle: {
    marginBottom: 14,
    fontSize: 17,
    lineHeight: 1.3,
  },

  tags: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginBottom: 14,
  },

  tag: {
    marginRight: 6,
    marginBottom: 6,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: colors.tagBorder,
    borderRadius: 12,
    backgroundColor: "rgba(0, 220, 124, 0.1)",
    color: colors.accent,
    fontFamily: "Helvetica-Bold",
    fontSize: 8,
  },

  paragraph: {
    marginBottom: 12,
    lineHeight: 1.4,
  },

  mainPoint: {
    marginBottom: 14,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderLeftWidth: 2,
    borderLeftColor: colors.accent,
    backgroundColor: colors.surface,
  },

  notice: {
    marginBottom: 12,
    fontSize: 10,
    lineHeight: 1.4,
  },

  link: {
    marginTop: 4,
    color: colors.accent,
    fontSize: 11,
    textDecoration: "underline",
  },

  disclaimer: {
    marginTop: 12,
    fontSize: 9,
    lineHeight: 1.4,
  },

  pageNumber: {
    position: "absolute",
    right: 34,
    bottom: 12,
    fontSize: 9,
    color: colors.text,
  },

  quizCard: {
    flex: 1,
    padding: 36,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 20,
    backgroundColor: colors.surface,
    justifyContent: "space-between",
  },

  quizBadge: {
    marginBottom: 14,
    color: colors.tagBorder,
    fontFamily: "Helvetica-Bold",
    fontSize: 13,
  },

  quizPrompt: {
    marginBottom: 24,
    color: colors.accent,
    fontFamily: "Helvetica-Bold",
    fontSize: 26,
    lineHeight: 1.25,
  },

  quizOptions: {
    marginBottom: 18,
  },

  quizOption: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 12,
    backgroundColor: colors.background,
  },

  quizOptionCorrect: {
    backgroundColor: "rgba(0, 220, 124, 0.18)",
    borderWidth: 2,
    borderColor: colors.accent,
  },

  quizOptionLetter: {
    width: 28,
    marginRight: 14,
    color: colors.accent,
    fontFamily: "Helvetica-Bold",
    fontSize: 15,
  },

  quizOptionText: {
    flex: 1,
    fontSize: 15,
    lineHeight: 1.35,
    color: colors.text,
  },

  quizOptionTag: {
    marginLeft: 12,
    paddingVertical: 3,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: colors.accent,
    color: colors.surface,
    fontFamily: "Helvetica-Bold",
    fontSize: 10,
  },

  quizEvidenceBox: {
    marginTop: 6,
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderLeftWidth: 3,
    borderLeftColor: colors.accent,
    backgroundColor: colors.background,
  },

  quizEvidenceLabel: {
    marginBottom: 6,
    color: colors.tagBorder,
    fontFamily: "Helvetica-Bold",
    fontSize: 11,
  },

  quizEvidenceText: {
    fontSize: 13,
    lineHeight: 1.4,
    color: colors.text,
  },

  quizSourceRow: {
    marginTop: 12,
    fontSize: 11,
    lineHeight: 1.4,
    color: colors.text,
  },
});

const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

const dateFormatter = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "long",
  timeStyle: "short",
});

function bodyFontSize(article: ExportableNews): number {
  const length = [
    article.title,
    article.subtitle ?? "",
    ...article.paragraphs.map((paragraph) => paragraph ?? ""),
  ].join(" ").length;

  if (length > 4000) return 10;
  if (length > 2800) return 11;

  return 12;
}

/**
 * Busca somente a imagem já informada pela API, pelo proxy local.
 * Não consulta a GNews e não acessa o corpo da matéria.
 *
 * URL ausente não é falha. Falha do proxy volta sem imagem para o PDF
 * seguir sem ela e o aviso contar a omissão; `limited` marca o caso do
 * limite de requisições (429), que pede para aguardar e exportar de novo.
 */
type PreparedImage = { image: string | null; limited: boolean };

async function prepareImage(url: string | null): Promise<PreparedImage> {
  const none: PreparedImage = { image: null, limited: false };

  if (!url) return none;

  try {
    const params = new URLSearchParams({ url });
    const response = await fetch(`/api/image-proxy?${params}`, {
      signal: AbortSignal.timeout(15_000),
    });
    const contentType = response.headers.get("content-type") ?? "";

    if (response.status === 429) return { image: null, limited: true };

    if (!response.ok || !contentType.includes("image/jpeg")) {
      return none;
    }

    const blob = await response.blob();

    if (blob.size > 5 * 1024 * 1024) {
      return none;
    }

    const image = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();

      reader.onload = () => {
        resolve(
          typeof reader.result === "string" ? reader.result : null,
        );
      };

      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });

    return { image, limited: false };
  } catch {
    return none;
  }
}

function NewsDocument({
  news,
  quizQuestions,
}: {
  news: PreparedNews[];
  quizQuestions: QuizQuestion[];
}) {
  const totalPages = news.length + quizQuestions.length * 2;

  return (
    <Document
      title="Tech News — Apresentação de notícias e quiz"
      author="Tech News"
      subject="Resumos de notícias e quiz gerados localmente com Ollama"
      language="pt-BR"
    >
      {news.map((article, index) => {
        const fontSize = bodyFontSize(article);

        return (
          <Page
            key={article.id}
            size="A3"
            orientation="landscape"
            style={styles.page}
            wrap={false}
          >
            <View style={styles.card}>
              <View style={styles.content}>
                <Text style={styles.date}>
                  {article.sourceName} · Publicada em{" "}
                  {dateFormatter.format(new Date(article.date))}
                </Text>

                <Text style={styles.title}>{article.title}</Text>

                {article.subtitle && (
                  <Text style={styles.subtitle}>
                    {article.subtitle}
                  </Text>
                )}

                <View style={styles.tags}>
                  {article.keywords.map((keyword, keywordIndex) => (
                    <Text
                      key={`${keyword}-${keywordIndex}`}
                      style={styles.tag}
                    >
                      {keyword}
                    </Text>
                  ))}
                </View>

                {article.paragraphs[0] && (
                  <Text style={[styles.paragraph, { fontSize }]}>
                    {article.paragraphs[0]}
                  </Text>
                )}

                {article.paragraphs[1] && (
                  <Text style={[styles.paragraph, { fontSize }]}>
                    {article.paragraphs[1]}
                  </Text>
                )}

                {article.paragraphs[2] && (
                  <View style={styles.mainPoint}>
                    <Text style={{ fontSize, lineHeight: 1.4 }}>
                      {article.paragraphs[2]}
                    </Text>
                  </View>
                )}

                {!article.hasSourceText && (
                  <Text style={styles.notice}>
                    A API não disponibilizou texto suficiente para
                    gerar um resumo da matéria.
                  </Text>
                )}

                <Link src={article.sourceUrl} style={styles.link}>
                  Ler publicação original
                </Link>

                <Text style={styles.disclaimer}>
                  Resumo por IA baseado no conteúdo disponibilizado
                  pela GNews, que pode estar incompleto. Confira a
                  fonte original.
                </Text>
              </View>

              <View style={styles.media}>
                {article.pdfImage && (
                  <Image
                    src={article.pdfImage}
                    style={styles.image}
                  />
                )}
              </View>
            </View>

            <Text style={styles.pageNumber}>
              {index + 1} / {totalPages}
            </Text>
          </Page>
        );
      })}

      {quizQuestions.flatMap((question, questionIndex) => {
        const questionPageNumber = news.length + questionIndex * 2 + 1;
        const answerPageNumber = questionPageNumber + 1;
        const source = news.find((item) => item.id === question.sourceId);

        return [
          <Page
            key={`quiz-q-${questionIndex}`}
            size="A3"
            orientation="landscape"
            style={styles.page}
            wrap={false}
          >
            <View style={styles.quizCard}>
              <View>
                <Text style={styles.quizBadge}>
                  Quiz · Pergunta {questionIndex + 1} de {quizQuestions.length}
                </Text>

                <Text style={styles.quizPrompt}>{question.prompt}</Text>

                <View style={styles.quizOptions}>
                  {question.options.map((option, optionIndex) => (
                    <View key={optionIndex} style={styles.quizOption}>
                      <Text style={styles.quizOptionLetter}>
                        {OPTION_LETTERS[optionIndex]})
                      </Text>
                      <Text style={styles.quizOptionText}>{option}</Text>
                    </View>
                  ))}
                </View>
              </View>

              <Text style={styles.disclaimer}>
                Quiz gerado por IA a partir dos resumos das notícias desta
                apresentação.
              </Text>
            </View>

            <Text style={styles.pageNumber}>
              {questionPageNumber} / {totalPages}
            </Text>
          </Page>,

          <Page
            key={`quiz-a-${questionIndex}`}
            size="A3"
            orientation="landscape"
            style={styles.page}
            wrap={false}
          >
            <View style={styles.quizCard}>
              <View>
                <Text style={styles.quizBadge}>
                  Quiz · Resposta {questionIndex + 1} de {quizQuestions.length}
                </Text>

                <Text style={styles.quizPrompt}>{question.prompt}</Text>

                <View style={styles.quizOptions}>
                  {question.options.map((option, optionIndex) => {
                    const isCorrect = optionIndex === question.correctIndex;

                    return (
                      <View
                        key={optionIndex}
                        style={
                          isCorrect
                            ? [styles.quizOption, styles.quizOptionCorrect]
                            : styles.quizOption
                        }
                      >
                        <Text style={styles.quizOptionLetter}>
                          {OPTION_LETTERS[optionIndex]})
                        </Text>
                        <Text style={styles.quizOptionText}>{option}</Text>
                        {isCorrect && (
                          <Text style={styles.quizOptionTag}>Correta</Text>
                        )}
                      </View>
                    );
                  })}
                </View>

                <View style={styles.quizEvidenceBox}>
                  <Text style={styles.quizEvidenceLabel}>Trecho do resumo</Text>
                  <Text style={styles.quizEvidenceText}>
                    {question.evidence}
                  </Text>
                </View>

                {source && (
                  <Text style={styles.quizSourceRow}>
                    Fonte: {source.sourceName} —{" "}
                    <Link src={source.sourceUrl} style={styles.link}>
                      {source.title}
                    </Link>
                  </Text>
                )}
              </View>

              <Text style={styles.disclaimer}>
                Resumo e quiz por IA baseados no conteúdo disponibilizado pela
                GNews, que pode estar incompleto. Confira a fonte original.
              </Text>
            </View>

            <Text style={styles.pageNumber}>
              {answerPageNumber} / {totalPages}
            </Text>
          </Page>,
        ];
      })}
    </Document>
  );
}

export default function ExportNewsButton({
  news,
  quizQuestions = [],
}: {
  news: ExportableNews[];
  quizQuestions?: QuizQuestion[];
}) {
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  async function exportPdf() {
    if (exporting || news.length === 0) return;

    setExporting(true);
    setError("");

    try {
      const prepared: PreparedNews[] = [];
      let missingImages = 0;
      let limitedImages = 0;

      // Sequencial para evitar vários downloads simultâneos.
      for (const article of news) {
        const { image: pdfImage, limited } = await prepareImage(
          article.imageUrl,
        );

        if (article.imageUrl && !pdfImage) {
          if (limited) limitedImages += 1;
          else missingImages += 1;
        }

        prepared.push({
          ...article,
          pdfImage,
        });
      }

      const blob = await pdf(
        <NewsDocument news={prepared} quizQuestions={quizQuestions} />,
      ).toBlob();

      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = objectUrl;
      link.download =
        `tech-news-apresentacao-${new Date().toISOString().slice(0, 10)}.pdf`;

      document.body.appendChild(link);
      link.click();
      link.remove();

      // Aguarda o navegador iniciar o download antes de liberar a URL.
      window.setTimeout(() => {
        URL.revokeObjectURL(objectUrl);
      }, 60_000);

      const notices: string[] = [];

      if (limitedImages > 0) {
        notices.push(
          limitedImages === 1
            ? "O PDF foi gerado, mas 1 imagem ficou de fora por excesso de requisições. Aguarde um minuto e exporte de novo."
            : `O PDF foi gerado, mas ${limitedImages} imagens ficaram de fora por excesso de requisições. Aguarde um minuto e exporte de novo.`,
        );
      }

      if (missingImages > 0) {
        notices.push(
          missingImages === 1
            ? "O PDF foi gerado, mas 1 imagem não pôde ser incluída."
            : `O PDF foi gerado, mas ${missingImages} imagens não puderam ser incluídas.`,
        );
      }

      if (notices.length > 0) setError(notices.join(" "));
    } catch {
      setError(
        "Não foi possível gerar o PDF. Tente novamente.",
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="pdf-export" aria-busy={exporting}>
      <button
        type="button"
        className="button button--ghost"
        disabled={exporting || news.length === 0}
        onClick={() => void exportPdf()}
      >
        {exporting
          ? "Gerando apresentação em PDF…"
          : "Exportar apresentação em PDF"}
      </button>

      {exporting && (
        <p className="pdf-export__status" role="status">
          Preparando o documento e as imagens disponíveis…
        </p>
      )}

      {error && (
        <p className="error-message" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}