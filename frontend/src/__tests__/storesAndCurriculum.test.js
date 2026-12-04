import { describe, it, expect, beforeEach } from 'vitest';
import { VSL400_WORDS } from '../data/vsl400Words';
import { VSL_SENTENCES } from '../data/sentencesData';
import { VSL_GRAMMAR_RULES, VSL_GRAMMAR_QUIZ } from '../data/grammarData';
import {
  addCustomWord,
  getAllWords,
  deleteWordById,
  toggleSaveLesson,
  getSavedLessons,
  removeSavedLesson,
  toggleSaveSentence,
  isSentenceSaved,
  removeSavedSentence,
} from '../data/wordsStore';
import {
  normalizeWordSlug,
  enrollWordInSrs,
  recordSrsChoice,
  isWordDueForReview,
  formatRemainingReviewTime,
} from '../data/srsStore';
import {
  analyzeLearnerCapability,
  generatePersonalizedPath,
  PRACTICE_HISTORY_KEY,
} from '../data/personalizedStore';
import {
  enrichStandardTopicCurriculum,
  buildVideoQuizQuestions,
  buildSignChallengeQueue,
  buildSavedReviewQueue,
  markStandardLessonCompleted,
  getStandardCompletedMap,
} from '../data/curriculumBuilder';

describe('Data Stores, SRS 6-Level Memory, Personalized Engine & 5-Phase Curriculum', () => {
  beforeEach(() => {
    localStorage.clear();
    global.fetch = async () => ({ ok: true, json: async () => ({}) });
  });

  it('TC-FE-DATA-01: Kiểm tra tính toàn vẹn của kho từ vựng VSL400, 100 câu VSL và 8 quy tắc ngữ pháp', () => {
    expect(VSL400_WORDS.length).toBeGreaterThanOrEqual(350);
    expect(VSL_SENTENCES.length).toBe(100);
    expect(VSL_GRAMMAR_RULES.length).toBe(8);

    // Mọi câu hỏi trắc nghiệm ngữ pháp đều có đúng 1 đáp án đúng
    VSL_GRAMMAR_QUIZ.forEach((q) => {
      const correctCount = q.options.filter((o) => o.isCorrect).length;
      expect(correctCount).toBe(1);
    });
  });

  it('TC-FE-WORD-02: Thêm từ mới tùy chỉnh, khử trùng lặp trong getAllWords và xóa/ẩn từ vựng', async () => {
    const baseCount = getAllWords().length;
    const added = await addCustomWord({
      id: 'w-custom-test-99',
      word: 'Sữa Đậu Nành',
      topic: 'food',
      topicLabel: 'Ẩm thực',
      description: 'Thức uống dinh dưỡng',
    });

    expect(added.isCustom).toBe(true);
    const afterAdd = getAllWords();
    expect(afterAdd.length).toBe(baseCount + 1);
    expect(afterAdd.some((w) => w.word === 'Sữa Đậu Nành')).toBe(true);

    await deleteWordById('w-custom-test-99');
    expect(getAllWords().some((w) => w.id === 'w-custom-test-99')).toBe(false);
  });

  it('TC-FE-BOOK-03: Đánh dấu Lưu / Bỏ lưu cho cả Bài học từ vựng và Câu giao tiếp VSL', () => {
    const sampleLesson = { id: 'les-banh-mi-moi', title: 'Bánh Mì Nóng', level: 'Dễ' };
    expect(toggleSaveLesson(sampleLesson, { id: 'food', title: 'Ẩm thực' })).toBe(true);
    expect(getSavedLessons().some((l) => l.id === 'les-banh-mi-moi')).toBe(true);

    // Bấm lần 2 -> Bỏ lưu
    expect(toggleSaveLesson(sampleLesson)).toBe(false);
    expect(getSavedLessons().some((l) => l.id === 'les-banh-mi-moi')).toBe(false);

    toggleSaveLesson(sampleLesson);
    removeSavedLesson('les-banh-mi-moi');
    expect(getSavedLessons().some((l) => l.id === 'les-banh-mi-moi')).toBe(false);

    // Lưu câu giao tiếp
    const sent = { id: 'sent-test-1', slug: 'sent-test-1', title: 'Tôi đi học', words: [] };
    expect(toggleSaveSentence(sent)).toBe(true);
    expect(isSentenceSaved('sent-test-1')).toBe(true);
    removeSavedSentence('sent-test-1');
    expect(isSentenceSaved('sent-test-1')).toBe(false);
  });

  it('TC-FE-SRS-04: Vòng đời SRS 6 mức độ nhớ (12h -> 1d -> 3d -> 7d -> 14d -> Nhớ Dài Hạn) và hạ bậc khi chọn "Sẽ ôn lại"', async () => {
    expect(normalizeWordSlug('vsl-Cảm Ơn!')).toBe('cam_on');
    expect(normalizeWordSlug('Đường Đi Khó')).toBe('duong_di_kho');

    const pastBase = Date.now() - 13 * 3600 * 1000; // Đã lưu cách đây 13 tiếng -> đến hạn ôn 12h
    const enrolled = enrollWordInSrs({
      wordSlug: 'cam_on',
      wordName: 'Cảm ơn',
      baseTimeMs: pastBase,
    });
    expect(enrolled.memoryLevel).toBe(0);
    expect(isWordDueForReview(enrolled)).toBe(true);
    expect(formatRemainingReviewTime(enrolled)).toContain('Đến hạn');

    // Tăng dần qua 5 lần bấm "Đã nhớ" ('remembered') tới mức 5 (Nhớ Dài Hạn)
    const expectedHours = [24, 72, 168, 336, 0];
    let latest = enrolled;
    for (let step = 0; step < 5; step++) {
      latest = await recordSrsChoice({
        wordSlug: 'cam_on',
        wordName: 'Cảm ơn',
        choice: 'remembered',
        score: 94,
      });
      expect(latest.memoryLevel).toBe(step + 1);
      expect(latest.intervalHours).toBe(expectedHours[step]);
    }
    expect(latest.isMastered).toBe(true);
    expect(isWordDueForReview(latest)).toBe(false);
    expect(formatRemainingReviewTime(latest)).toContain('Đã nhớ dài hạn');

    // Khi chọn "Sẽ ôn lại" ('review_again') -> quay về mức 0, hẹn sau 12h, tăng lapseCount
    const resetEntry = await recordSrsChoice({
      wordSlug: 'cam_on',
      wordName: 'Cảm ơn',
      choice: 'review_again',
      score: 81,
      failedAttempts: 1,
    });
    expect(resetEntry.memoryLevel).toBe(0);
    expect(resetEntry.isMastered).toBe(false);
    expect(resetEntry.intervalHours).toBe(12);
    expect(resetEntry.lapseCount).toBeGreaterThanOrEqual(2);
    expect(formatRemainingReviewTime(resetEntry, Date.now())).toContain('Ôn sau');
  });

  it('TC-FE-ADAPT-05: Động cơ thích ứng phân loại chính xác tốc độ học (NEW_LEARNER, FAST_PACED, NEEDS_REINFORCEMENT, STEADY)', () => {
    localStorage.setItem(PRACTICE_HISTORY_KEY, JSON.stringify([]));
    expect(analyzeLearnerCapability().status).toBe('NEW_LEARNER');

    localStorage.setItem(
      PRACTICE_HISTORY_KEY,
      JSON.stringify([
        { word: 'A', score: 95, passed: true },
        { word: 'B', score: 92, passed: true },
        { word: 'C', score: 90, passed: true },
        { word: 'D', score: 91, passed: true },
        { word: 'E', score: 89, passed: true },
      ])
    );
    const fast = analyzeLearnerCapability();
    expect(fast.status).toBe('FAST_PACED');
    expect(fast.fastTrackUnlocked).toBe(true);

    localStorage.setItem(
      PRACTICE_HISTORY_KEY,
      JSON.stringify([
        { word: 'A', score: 55, passed: false },
        { word: 'B', score: 62, passed: false },
        { word: 'C', score: 68, passed: false },
      ])
    );
    const reinforce = analyzeLearnerCapability();
    expect(reinforce.status).toBe('NEEDS_REINFORCEMENT');
    expect(reinforce.hasBooster).toBe(true);

    // Sinh lộ trình cho cả 3 cấp độ đầu vào
    ['beginner', 'elementary', 'intermediate'].forEach((lvl) => {
      const stages = generatePersonalizedPath(lvl, reinforce);
      expect(Array.isArray(stages)).toBe(true);
      expect(stages.length).toBeGreaterThan(0);
    });
  });

  it('TC-FE-CURR-06: Bộ xây dựng chương trình học 5 giai đoạn, Trắc nghiệm Video xoay đáp án A/B/C/D và Hàng đợi Ôn từ đã lưu', () => {
    const sampleWords = VSL400_WORDS.slice(0, 14).map((w) => ({
      id: `lesson-${w.slug}`,
      slug: w.slug,
      title: w.word,
      type: 'word',
    }));

    const enriched = enrichStandardTopicCurriculum({
      id: 'greeting',
      title: 'Chào hỏi',
      grammarRuleId: 'rule-sov',
      grammarRuleTitle: 'Quy tắc SOV',
      lessons: sampleWords,
      sampleSentences: [{ slug: 'em-cam-on-anh', title: 'Em cảm ơn anh' }],
    });

    const types = new Set(enriched.lessons.map((l) => l.type));
    expect(types.has('grammar')).toBe(true);
    expect(types.has('quiz_theory')).toBe(true);
    expect(types.has('word')).toBe(true);
    expect(types.has('quiz_video')).toBe(true);
    expect(types.has('saved_review')).toBe(true);
    expect(types.has('sentence')).toBe(true);
    expect(types.has('challenge_sign')).toBe(true);

    // Kiểm tra bộ sinh Trắc nghiệm Video không trùng đáp án và đúng 1 đáp án đúng/câu
    const vQuiz = buildVideoQuizQuestions(sampleWords.slice(0, 4), VSL400_WORDS, 4);
    expect(vQuiz).toHaveLength(4);
    vQuiz.forEach((q) => {
      expect(q.options).toHaveLength(4);
      expect(q.options.filter((o) => o.isCorrect)).toHaveLength(1);
    });

    expect(buildSignChallengeQueue(sampleWords, VSL400_WORDS, 4)).toHaveLength(4);

    // Hàng đợi ôn từ đã lưu ưu tiên từ cùng chủ đề lên đầu
    const reviewQueue = buildSavedReviewQueue({
      trackedWords: [
        { slug: 'other_word', wordName: 'Từ khác', topicId: 'food', isSavedBookmark: true },
        { slug: 'same_topic_word', wordName: 'Cùng chủ đề', topicId: 'greeting', isSavedBookmark: true },
      ],
      topicId: 'greeting',
      stageWords: sampleWords,
      maxCount: 4,
    });
    expect(reviewQueue[0].slug).toBe('same_topic_word');

    // Ghi nhận điểm hoàn thành bài học giữ lại điểm cao nhất
    markStandardLessonCompleted('act-theory-greeting', 80);
    markStandardLessonCompleted('act-theory-greeting', 95);
    markStandardLessonCompleted('act-theory-greeting', 70);
    expect(getStandardCompletedMap()['act-theory-greeting']).toBe(95);
  });
});
