from typing import List, Optional, Literal
from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

class EmailCodeRequest(BaseModel):
    email: EmailStr
    purpose: Literal["register", "reset"]


class PasswordResetRequest(BaseModel):
    email: EmailStr
    code: str = Field(pattern=r"^[0-9]{6}$")
    password: str = Field(min_length=8, max_length=128)


class RegisterRequest(BaseModel):
    code: Optional[str] = Field(default=None, pattern=r"^[0-9]{6}$")
    name: str = Field(..., min_length=2, max_length=100)
    email: EmailStr = Field(..., max_length=255)
    password: str = Field(..., min_length=8, max_length=128)

class LoginRequest(BaseModel):
    email: EmailStr
    password: str

class AuthResponse(BaseModel):
    name: str

class RegisterResponse(BaseModel):
    message: str

class UpdateProfileRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)

class ProfileResponse(BaseModel):
    name: str
    email: str
    memberSince: str
    interviewsCompleted: int
    averageScore: float

class CreateSessionRequest(BaseModel):
    targetRole: Optional[str] = Field(default=None, min_length=2, max_length=100)
    techStack: Optional[str] = Field(default=None, max_length=1000)
    resumeSummary: Optional[str] = Field(default=None, min_length=20, max_length=12000)
    numberOfQuestions: int = Field(default=5, ge=3, le=15)
    practiceMode: str = Field(default="Mixed", pattern="^(Mixed|Technical|Behavioral|Rapid Fire|Resume Based)$")
    difficulty: str = Field(default="Adaptive", pattern="^(Adaptive|Easy|Medium|Hard)$")

    @field_validator("targetRole", "techStack", mode="before")
    @classmethod
    def normalize_optional_context(cls, value):
        if isinstance(value, str):
            return value.strip() or None
        return value

    @model_validator(mode="after")
    def validate_practice_context(self):
        if "practiceMode" not in self.model_fields_set and self.resumeSummary and not (self.targetRole or self.techStack):
            self.practiceMode = "Resume Based"
        if self.practiceMode == "Resume Based":
            if not self.resumeSummary:
                raise ValueError("Upload a résumé to start a résumé-based interview.")
        elif not self.targetRole or not self.techStack:
            raise ValueError("Target role and tech stack / skills are required for this practice mode.")
        return self

class SubmitAnswerRequest(BaseModel):
    answerText: str = Field(..., min_length=5, max_length=10000)

class RubricScore(BaseModel):
    correctness: int = Field(ge=0, le=10)
    depth: int = Field(ge=0, le=10)
    communication: int = Field(ge=0, le=10)
    relevance: int = Field(ge=0, le=10)

class QuestionResponse(BaseModel):
    id: int
    questionText: str
    category: Optional[str] = None
    difficulty: str = "Medium"
    skill: Optional[str] = None
    orderIndex: int

class FeedbackResponse(BaseModel):
    questionId: int
    answerId: Optional[int] = None
    score: int = Field(ge=0, le=10)
    feedback: str
    idealAnswerPoints: str
    rubric: RubricScore
    missingConcepts: List[str] = []
    nextQuestion: Optional[QuestionResponse] = None

class SkillGap(BaseModel):
    skill: str
    averageScore: float
    attempts: int
    priority: str
    recommendation: str

class SessionSummaryResponse(BaseModel):
    sessionId: int
    targetRole: str
    averageScore: float
    questionsAnswered: int
    totalQuestions: int
    feedbackList: List[FeedbackResponse]
    skillGaps: List[SkillGap]
    practicePlan: List[str]

class HumanReviewRequest(BaseModel):
    answerId: int
    humanScore: int = Field(ge=0, le=10)
    humanNotes: str = Field(default="", max_length=2000)

class EvaluationDashboard(BaseModel):
    reviewedAnswers: int
    meanAbsoluteError: Optional[float] = None
    averageAiScore: Optional[float] = None
    averageHumanScore: Optional[float] = None
    agreementRate: Optional[float] = None
