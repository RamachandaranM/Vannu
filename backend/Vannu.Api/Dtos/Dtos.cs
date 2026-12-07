namespace Vannu.Api.Dtos;

public record RegisterRequest(string Name, string Email, string Password);
public record LoginRequest(string Email, string Password);
public record GoogleLoginRequest(string IdToken);
public record VerifyOtpRequest(string Email, string Code);
public record ResendOtpRequest(string Email);
public record ForgotPasswordRequest(string Email);
public record ResetPasswordRequest(string Email, string Code, string NewPassword);

public record AuthResponse(string Token, UserDto User);
public record UserDto(int Id, string Name, string Email, string? Phone, string Role, string? AvatarUrl, string? Address);

public record AddressDto(int Id, string Label, string Line1, string City, string State, string Zip, string? Phone, bool IsDefault);
public record SaveAddressRequest(string Label, string Line1, string City, string State, string Zip, string? Phone, bool IsDefault);
public record UpdateProfileRequest(string Name, string? Phone);

public record OrderItemRequest(string Slug, int Qty);
public record PlaceOrderRequest(
    string Name, string Email, string Phone,
    string PaymentMethod,
    string DeliveryLine1, string DeliveryCity, string DeliveryState, string DeliveryZip,
    string BillingLine1, string BillingCity, string BillingState, string BillingZip,
    List<OrderItemRequest> Items,
    string? IdempotencyKey = null);

public record OrderPlacedResponse(
    string Ref,
    decimal Total,
    string PaymentMethod,
    string? RazorpayOrderId,
    string? RazorpayKeyId,
    long? RazorpayAmount,
    string? RazorpayCurrency,
    string Status = "Processing",
    string PaymentStatus = "Pending",
    string? PaymentId = null,
    bool AlreadyPaid = false);

public record PaymentVerifyRequest(string OrderRef, string RazorpayOrderId, string RazorpayPaymentId, string RazorpaySignature);

public record SaveProductRequest(string Slug, string Name, string Meta, string? Tag, string Category,
    decimal Price, decimal? Mrp, string Image, string ShortDesc, string Description, string? Ingredients,
    int Stock, bool IsActive);

public record UpdateStatusRequest(string Status);

public record StoreProfileDto(
    string Name, string LegalName, string Address, string Gstin, string Fssai,
    string Email, string Phone, string State, decimal GstRate, string HsnCode,
    string StoreUrl, string SupportEmail,
    string InstagramUrl, string FacebookUrl, string YoutubeUrl,
    DateTime UpdatedAt, string? UpdatedBy);

public record SaveStoreProfileRequest(
    string Name, string LegalName, string Address, string Gstin, string Fssai,
    string Email, string Phone, string State, decimal? GstRate, string HsnCode,
    string StoreUrl, string SupportEmail,
    string InstagramUrl, string FacebookUrl, string YoutubeUrl);

public record AdminRefundRequest(decimal? Amount = null);

public record CreateReviewRequest(int Stars, string? Text, string? VideoUrl);
