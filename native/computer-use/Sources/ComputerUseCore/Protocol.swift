import Foundation

public enum JSONValue: Codable, Equatable, Sendable {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([JSONValue])
  case object([String: JSONValue])

  public init(from decoder: Decoder) throws {
    let container = try decoder.singleValueContainer()
    if container.decodeNil() {
      self = .null
    } else if let value = try? container.decode(Bool.self) {
      self = .bool(value)
    } else if let value = try? container.decode(Double.self) {
      self = .number(value)
    } else if let value = try? container.decode(String.self) {
      self = .string(value)
    } else if let value = try? container.decode([JSONValue].self) {
      self = .array(value)
    } else {
      self = .object(try container.decode([String: JSONValue].self))
    }
  }

  public func encode(to encoder: Encoder) throws {
    var container = encoder.singleValueContainer()
    switch self {
    case .null: try container.encodeNil()
    case let .bool(value): try container.encode(value)
    case let .number(value): try container.encode(value)
    case let .string(value): try container.encode(value)
    case let .array(value): try container.encode(value)
    case let .object(value): try container.encode(value)
    }
  }

  public subscript(key: String) -> JSONValue? {
    guard case let .object(object) = self else { return nil }
    return object[key]
  }

  public var stringValue: String? {
    guard case let .string(value) = self else { return nil }
    return value
  }

  public var doubleValue: Double? {
    switch self {
    case let .number(value): return value
    case let .string(value): return Double(value)
    default: return nil
    }
  }

  public var intValue: Int? {
    guard let value = doubleValue, value.rounded() == value else { return nil }
    return Int(value)
  }

  public var boolValue: Bool? {
    guard case let .bool(value) = self else { return nil }
    return value
  }
}

public enum JSONBridge {
  public static func value<T: Encodable>(_ input: T) throws -> JSONValue {
    let data = try JSONEncoder().encode(input)
    return try JSONDecoder().decode(JSONValue.self, from: data)
  }
}

public struct HelperRequest: Decodable, Sendable {
  public let id: Int
  public let op: String
  public let params: JSONValue?
}

public struct HelperResponse: Encodable, Sendable {
  public let id: Int
  public let ok: Bool
  public let result: JSONValue?
  public let error: HelperError?

  public static func success(id: Int, result: JSONValue) -> HelperResponse {
    HelperResponse(id: id, ok: true, result: result, error: nil)
  }

  public static func failure(id: Int, error: HelperError) -> HelperResponse {
    HelperResponse(id: id, ok: false, result: nil, error: error)
  }
}

public struct HelperError: Encodable, Sendable {
  public let code: String
  public let message: String
  public let remediation: String?

  public init(code: String, message: String, remediation: String? = nil) {
    self.code = code
    self.message = message
    self.remediation = remediation
  }
}

public struct ComputerUseFailure: Error, Sendable {
  public let error: HelperError

  public init(_ code: String, _ message: String, remediation: String? = nil) {
    self.error = HelperError(code: code, message: message, remediation: remediation)
  }
}
